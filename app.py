import logging
import os
import uuid
import shutil
from datetime import datetime, timedelta
from functools import wraps

import mimetypes
from io import BytesIO
from flask import Flask, request, jsonify, session, send_from_directory, send_file, render_template, redirect, url_for
from flask_socketio import SocketIO, emit, join_room
from flask_cors import CORS
from werkzeug.utils import secure_filename

try:
    from flask_limiter import Limiter
    from flask_limiter.util import get_remote_address
    HAS_LIMITER = True
except ImportError:
    HAS_LIMITER = False

from config import SECRET_KEY, HOST, PORT, DEBUG, UPLOAD_FOLDER, AVATAR_FOLDER, STICKER_FOLDER
from crypto_utils import encrypt_file, decrypt_file, get_server_key
from database import (
    init_db, register_user, login_user, update_last_active, get_user_status,
    search_users, get_chats, save_message, get_messages, mark_messages_as_read,
    create_group, add_group_member, remove_group_member, get_group_members,
    set_admin_only_messages, appoint_admin, revoke_admin, delete_message,
    is_user_admin_or_creator, update_user_profile, get_user_profile,
    get_user_stats, create_report, get_reports, resolve_report,
    is_admin, set_admin, get_all_users, ban_user, unban_user, delete_user,
    get_admin_stats, get_all_groups, delete_group_admin,
    add_contact, remove_contact, get_contacts, is_contact,
    add_story, get_stories, get_user_stories, delete_story,
    add_user_avatar, get_user_avatars, delete_user_avatar, set_active_avatar,
    change_username,
    block_user_by_user, unblock_user_by_user, get_blocked_by_user, is_blocked_by_user,
    call_start, call_answered, call_finish,
    get_call_history_for_pair, get_all_call_history,
    update_admin_permissions, set_member_nickname,
    get_shared_stats, get_shared_media, get_shared_groups,
    toggle_reaction, get_reactions, get_reactions_bulk,
    create_poll, vote_poll, retract_vote, get_poll,
    pin_message, unpin_message, get_pinned_message, get_direct_chat_id,
    edit_message, search_messages_in_chat,
    update_group_info, get_group_info, generate_invite_code,
    revoke_invite_code, join_by_invite, search_global,
    create_scheduled_message, get_scheduled_messages, get_due_scheduled_messages,
    mark_scheduled_sent, delete_scheduled_message,
    get_setting, set_setting, get_all_settings,
)

logging.basicConfig(filename='app.log', level=logging.DEBUG)

app = Flask(__name__, template_folder='templates', static_folder='static')

# ─── Security config ───
app.config['SECRET_KEY'] = SECRET_KEY
app.config['SESSION_COOKIE_HTTPONLY'] = True
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'
app.config['SESSION_COOKIE_SECURE'] = False  # Set True only with HTTPS
app.config['PERMANENT_SESSION_LIFETIME'] = timedelta(days=7)
app.config['MAX_CONTENT_LENGTH'] = 50 * 1024 * 1024  # 50MB max upload
app.config['UPLOAD_FOLDER'] = UPLOAD_FOLDER
app.config['AVATAR_FOLDER'] = AVATAR_FOLDER
app.config['STICKER_FOLDER'] = STICKER_FOLDER

socketio = SocketIO(app, cors_allowed_origins="*")
CORS(app, supports_credentials=True)

# ─── Rate limiting ───
if HAS_LIMITER:
    limiter = Limiter(get_remote_address, app=app, default_limits=["200 per minute"],
                      storage_uri="memory://")
else:
    limiter = None

init_db()

for folder in [UPLOAD_FOLDER, AVATAR_FOLDER, STICKER_FOLDER,
               os.path.join(STICKER_FOLDER, 'common')]:
    os.makedirs(folder, exist_ok=True)


# ─── Security headers ───
@app.after_request
def security_headers(response):
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['X-Frame-Options'] = 'DENY'
    response.headers['X-XSS-Protection'] = '1; mode=block'
    response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
    if not DEBUG:
        response.headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains'
    return response


def update_user_activity(username):
    if username:
        update_last_active(username)


def admin_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if 'username' not in session or not is_admin(session['username']):
            return jsonify({'error': 'Доступ запрещён'}), 403
        return f(*args, **kwargs)
    return decorated


# ─── Pages ───

@app.route('/')
def index():
    return render_template('index.html')


@app.route('/chat.html')
def chat():
    if 'username' not in session:
        return redirect('/')
    return render_template('chat.html', username=session['username'])


@app.route('/admin')
def admin_page():
    if 'username' not in session or not is_admin(session['username']):
        return redirect('/')
    return render_template('admin.html', username=session['username'])


# ─── Auth ───

@app.route('/register', methods=['POST'])
def register():
    if get_setting('registration_enabled', 'true') != 'true':
        return jsonify({'success': False, 'message': 'Регистрация отключена администратором'}), 403
    data = request.get_json()
    username = data.get('username', '').strip()
    phone = data.get('phone', '').strip()
    password = data.get('password', '')
    if not username or not phone or not password:
        return jsonify({'success': False, 'message': 'Заполните все поля'}), 400
    # Sanitize username
    import re
    if not re.match(r'^[a-zA-Z0-9][a-zA-Z0-9._]{1,28}[a-zA-Z0-9]$', username) or '..' in username or '__' in username:
        return jsonify({'success': False, 'message': 'Логин: только латиница, цифры, _ и . (3–30 символов)'}), 400
    success, msg = register_user(username, phone, password)
    if success:
        session.permanent = True
        session['username'] = username
        update_user_activity(username)
        os.makedirs(os.path.join(STICKER_FOLDER, username), exist_ok=True)
        return jsonify({'success': True})
    return jsonify({'success': False, 'message': msg}), 400


@app.route('/login', methods=['POST'])
def login():
    data = request.get_json()
    phone = data.get('phone', '').strip()
    password = data.get('password', '')
    username, msg = login_user(phone, password)
    if username:
        session.permanent = True
        session['username'] = username
        update_user_activity(username)
        os.makedirs(os.path.join(STICKER_FOLDER, username), exist_ok=True)
        return jsonify({'success': True, 'is_admin': is_admin(username)})
    return jsonify({'success': False, 'message': msg}), 401


@app.route('/logout', methods=['POST'])
def logout():
    session.pop('username', None)
    return jsonify({'success': True})


@app.route('/check_auth')
def check_auth():
    if 'username' in session:
        return jsonify({'authenticated': True, 'username': session['username'],
                        'is_admin': is_admin(session['username'])})
    return jsonify({'authenticated': False})


# ─── Search / Chats ───

@app.route('/search')
def search():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    query = request.args.get('query', '')
    update_user_activity(session['username'])
    return jsonify(search_users(query, session['username']))


@app.route('/chats')
def get_chats_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    update_user_activity(session['username'])
    return jsonify(get_chats(session['username']))


# ─── Profile ───

@app.route('/profile', methods=['POST'])
def update_profile():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    username = session['username']
    full_name = request.form.get('full_name')
    bio = request.form.get('bio')
    birthday = request.form.get('birthday')
    position = request.form.get('position')
    department = request.form.get('department')
    email = request.form.get('email')
    avatar_path = request.form.get('avatar_path')
    update_user_activity(username)
    if update_user_profile(username, full_name, bio, birthday, position, department, email, avatar_path):
        return jsonify({'success': True})
    return jsonify({'success': False, 'message': 'Ошибка обновления профиля'}), 400


@app.route('/profile/<username>', methods=['GET'])
def get_profile(username):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    update_user_activity(session['username'])
    profile = get_user_profile(username)
    if profile:
        stats = get_user_stats(username)
        profile['stats'] = stats
        profile['is_contact'] = is_contact(session['username'], username)
        profile['is_blocked'] = is_blocked_by_user(
            session['username'], username)
        return jsonify({'success': True, 'profile': profile})
    return jsonify({'success': False, 'message': 'Профиль не найден'}), 404


# ─── Reports (жалобы) ───

@app.route('/report', methods=['POST'])
def report_user():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    data = request.get_json()
    reported_user = data.get('username')
    reason = data.get('reason', '').strip()
    if not reported_user or not reason:
        return jsonify({'success': False, 'message': 'Укажите причину жалобы'}), 400
    if reported_user == session['username']:
        return jsonify({'success': False, 'message': 'Нельзя пожаловаться на себя'}), 400
    create_report(session['username'], reported_user, reason)
    return jsonify({'success': True, 'message': 'Жалоба отправлена'})


# ─── Stories ───

@app.route('/stories')
def get_stories_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(get_stories())


@app.route('/stories/add', methods=['POST'])
def add_story_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    if 'image' not in request.files:
        return jsonify({'success': False, 'message': 'Нет изображения'}), 400
    file = request.files['image']
    caption = request.form.get('caption', '')
    duration_hours = int(request.form.get('duration_hours', 24))
    filename = secure_filename(
        f"story_{session['username']}_{uuid.uuid4()}_{file.filename}")
    stories_dir = os.path.join(UPLOAD_FOLDER, 'stories')
    os.makedirs(stories_dir, exist_ok=True)
    file.save(os.path.join(stories_dir, filename))
    add_story(session['username'],
              f'/uploads/stories/{filename}', caption, duration_hours)
    return jsonify({'success': True})


@app.route('/stories/<int:story_id>/delete', methods=['POST'])
def delete_story_route(story_id):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    delete_story(story_id, session['username'])
    return jsonify({'success': True})


# ─── Avatar Gallery ───

@app.route('/avatars')
def get_avatars_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(get_user_avatars(session['username']))


@app.route('/avatars/add', methods=['POST'])
def add_avatar_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    if 'avatar' not in request.files:
        return jsonify({'success': False, 'message': 'Нет файла'}), 400
    file = request.files['avatar']
    filename = secure_filename(
        f"{session['username']}_{uuid.uuid4()}_{file.filename}")
    file.save(os.path.join(AVATAR_FOLDER, filename))
    avatar_path = f'/uploads/avatars/{filename}'
    set_active = request.form.get('set_active', 'true') == 'true'
    add_user_avatar(session['username'], avatar_path, set_active)
    return jsonify({'success': True, 'avatar_path': avatar_path})


@app.route('/avatars/<int:avatar_id>/delete', methods=['POST'])
def delete_avatar_route(avatar_id):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    delete_user_avatar(avatar_id, session['username'])
    return jsonify({'success': True})


@app.route('/avatars/<int:avatar_id>/set_active', methods=['POST'])
def set_active_avatar_route(avatar_id):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    set_active_avatar(avatar_id, session['username'])
    return jsonify({'success': True})


# ─── Username change ───

@app.route('/change_username', methods=['POST'])
def change_username_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    data = request.get_json()
    new_username = data.get('new_username', '').strip()
    if not new_username or len(new_username) < 3:
        return jsonify({'success': False, 'message': 'Минимум 3 символа'}), 400
    success, msg = change_username(session['username'], new_username)
    if success:
        session['username'] = new_username
        return jsonify({'success': True})
    return jsonify({'success': False, 'message': msg}), 400


# ─── Contacts ───

@app.route('/contacts')
def get_contacts_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(get_contacts(session['username']))


@app.route('/contacts/add', methods=['POST'])
def add_contact_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    data = request.get_json()
    contact = data.get('username')
    if not contact or contact == session['username']:
        return jsonify({'success': False, 'message': 'Некорректный контакт'}), 400
    if add_contact(session['username'], contact, data.get('nickname')):
        return jsonify({'success': True})
    return jsonify({'success': False, 'message': 'Контакт уже добавлен'}), 400


@app.route('/contacts/remove', methods=['POST'])
def remove_contact_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    data = request.get_json()
    remove_contact(session['username'], data.get('username'))
    return jsonify({'success': True})


# ─── User Blocks ───

@app.route('/blocked')
def get_blocked_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(get_blocked_by_user(session['username']))


@app.route('/block', methods=['POST'])
def block_user_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    data = request.get_json()
    target = data.get('username')
    if not target or target == session['username']:
        return jsonify({'success': False, 'message': 'Некорректный пользователь'}), 400
    block_user_by_user(session['username'], target)
    return jsonify({'success': True})


@app.route('/unblock', methods=['POST'])
def unblock_user_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    data = request.get_json()
    unblock_user_by_user(session['username'], data.get('username'))
    return jsonify({'success': True})


# ─── File uploads ───

@app.route('/upload', methods=['POST'])
def upload_file():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    if 'file' not in request.files:
        return jsonify({'success': False, 'message': 'No file provided'}), 400
    file = request.files['file']
    if file.filename == '':
        return jsonify({'success': False, 'message': 'No file selected'}), 400
    filename = secure_filename(str(uuid.uuid4()) + '_' + file.filename)
    file_data = file.read()
    encrypted_data = encrypt_file(file_data, get_server_key())
    with open(os.path.join(UPLOAD_FOLDER, filename), 'wb') as f:
        f.write(encrypted_data)
    update_user_activity(session['username'])
    return jsonify({'success': True, 'filePath': f'/uploads/{filename}'})


@app.route('/upload_avatar', methods=['POST'])
def upload_avatar():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    if 'avatar' not in request.files:
        return jsonify({'success': False, 'message': 'No avatar provided'}), 400
    file = request.files['avatar']
    if file.filename == '':
        return jsonify({'success': False, 'message': 'No avatar selected'}), 400
    try:
        filename = secure_filename(
            f"{session['username']}_{uuid.uuid4()}_{file.filename}")
        file.save(os.path.join(AVATAR_FOLDER, filename))
        update_user_activity(session['username'])
        return jsonify({'success': True, 'avatarPath': f'/uploads/avatars/{filename}'})
    except Exception as e:
        logging.error(f"Error saving avatar: {e}")
        return jsonify({'success': False, 'message': 'Failed to save avatar'}), 500


@app.route('/upload_sticker', methods=['POST'])
def upload_sticker():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    if 'sticker' not in request.files:
        return jsonify({'success': False, 'message': 'No sticker provided'}), 400
    file = request.files['sticker']
    if file.filename == '':
        return jsonify({'success': False, 'message': 'No sticker selected'}), 400
    try:
        filename = secure_filename(
            f"{session['username']}_{uuid.uuid4()}_{file.filename}")
        user_sticker_path = os.path.join(STICKER_FOLDER, session['username'])
        os.makedirs(user_sticker_path, exist_ok=True)
        file.save(os.path.join(user_sticker_path, filename))
        update_user_activity(session['username'])
        return jsonify({'success': True, 'stickerPath': f'/stickers/{session["username"]}/{filename}'})
    except Exception as e:
        logging.error(f"Error saving sticker: {e}")
        return jsonify({'success': False, 'message': 'Failed to save sticker'}), 500


@app.route('/stickers', methods=['GET'])
def get_stickers():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    user_sticker_path = os.path.join(STICKER_FOLDER, session['username'])
    common_sticker_path = os.path.join(STICKER_FOLDER, 'common')
    user_stickers = []
    if os.path.exists(user_sticker_path):
        for f in os.listdir(user_sticker_path):
            if os.path.isfile(os.path.join(user_sticker_path, f)):
                user_stickers.append(
                    {'path': f'/stickers/{session["username"]}/{f}', 'filename': f})
    common_stickers = []
    if os.path.exists(common_sticker_path):
        for f in os.listdir(common_sticker_path):
            if os.path.isfile(os.path.join(common_sticker_path, f)):
                common_stickers.append(
                    {'path': f'/stickers/common/{f}', 'filename': f})
    update_user_activity(session['username'])
    return jsonify({'user_stickers': user_stickers, 'common_stickers': common_stickers})


@app.route('/copy_sticker', methods=['POST'])
def copy_sticker():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    data = request.get_json()
    sticker_path = data.get('stickerPath')
    if not sticker_path or not sticker_path.startswith('/stickers/'):
        return jsonify({'success': False, 'message': 'Invalid sticker path'}), 400
    try:
        source_path = os.path.join(
            STICKER_FOLDER, sticker_path.replace('/stickers/', '', 1))
        if not os.path.exists(source_path):
            return jsonify({'success': False, 'message': 'Sticker not found'}), 404
        source_filename = os.path.basename(sticker_path)
        dest_filename = secure_filename(
            f"{session['username']}_{uuid.uuid4()}_{source_filename}")
        dest_path = os.path.join(
            STICKER_FOLDER, session['username'], dest_filename)
        shutil.copy2(source_path, dest_path)
        update_user_activity(session['username'])
        return jsonify({'success': True, 'stickerPath': f'/stickers/{session["username"]}/{dest_filename}'})
    except Exception as e:
        logging.error(f"Error copying sticker: {e}")
        return jsonify({'success': False, 'message': 'Failed to copy sticker'}), 500


@app.route('/uploads/<path:filename>')
def uploaded_file(filename):
    filepath = os.path.join(UPLOAD_FOLDER, filename)
    try:
        with open(filepath, 'rb') as f:
            data = f.read()
        decrypted = decrypt_file(data, get_server_key())
        mime_type = mimetypes.guess_type(
            filename)[0] or 'application/octet-stream'
        return send_file(BytesIO(decrypted), mimetype=mime_type,
                         download_name=os.path.basename(filename), as_attachment=False)
    except Exception:
        # Файл не зашифрован (аватарки, старые файлы) — отдаём как есть
        return send_from_directory(UPLOAD_FOLDER, filename)


@app.route('/stickers/<path:filename>')
def sticker_file(filename):
    return send_from_directory(STICKER_FOLDER, filename)


@app.route('/user_status', methods=['GET'])
def get_user_status_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    username = request.args.get('username')
    update_user_activity(session['username'])
    if username:
        return jsonify({'username': username, 'online': get_user_status(username)})
    users = search_users('', session['username'])
    return jsonify([{'username': u, 'online': get_user_status(u)} for u in users])


# ─── Admin API ───

@app.route('/api/admin/stats')
@admin_required
def api_admin_stats():
    return jsonify(get_admin_stats())


@app.route('/api/admin/users')
@admin_required
def api_admin_users():
    return jsonify(get_all_users())


@app.route('/api/admin/users/<username>/ban', methods=['POST'])
@admin_required
def api_admin_ban(username):
    data = request.get_json() or {}
    reason = data.get('reason', 'Нарушение правил')
    ban_user(username, reason)
    return jsonify({'success': True})


@app.route('/api/admin/users/<username>/unban', methods=['POST'])
@admin_required
def api_admin_unban(username):
    unban_user(username)
    return jsonify({'success': True})


@app.route('/api/admin/users/<username>/delete', methods=['POST'])
@admin_required
def api_admin_delete_user(username):
    delete_user(username)
    return jsonify({'success': True})


@app.route('/api/admin/users/<username>/set_admin', methods=['POST'])
@admin_required
def api_admin_set_admin(username):
    data = request.get_json() or {}
    set_admin(username, data.get('value', True))
    return jsonify({'success': True})


@app.route('/api/admin/reports')
@admin_required
def api_admin_reports():
    status = request.args.get('status')
    return jsonify(get_reports(status))


@app.route('/api/admin/reports/<int:report_id>/resolve', methods=['POST'])
@admin_required
def api_admin_resolve_report(report_id):
    data = request.get_json()
    resolve_report(report_id, data.get('comment', ''),
                   data.get('action', 'resolved'))
    return jsonify({'success': True})


@app.route('/api/admin/groups')
@admin_required
def api_admin_groups():
    return jsonify(get_all_groups())


@app.route('/api/admin/groups/<int:group_id>/delete', methods=['POST'])
@admin_required
def api_admin_delete_group(group_id):
    delete_group_admin(group_id)
    return jsonify({'success': True})


# ─── Admin Settings API ───

@app.route('/api/admin/settings', methods=['GET'])
@admin_required
def api_admin_get_settings():
    return jsonify(get_all_settings())


@app.route('/api/admin/settings', methods=['POST'])
@admin_required
def api_admin_save_settings():
    data = request.get_json()
    if not data:
        return jsonify({'success': False}), 400
    for key, value in data.items():
        set_setting(key, value)
    return jsonify({'success': True})


@app.route('/api/registration_status')
def api_registration_status():
    return jsonify({'enabled': get_setting('registration_enabled', 'true') == 'true'})


# ─── Group info API ───

@app.route('/group_info/<int:group_id>')
def group_info_route(group_id):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    info = get_group_info(group_id)
    if info:
        return jsonify(info)
    return jsonify({'error': 'Not found'}), 404


@app.route('/group_info/<int:group_id>/update', methods=['POST'])
def update_group_info_route(group_id):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    data = request.get_json() or {}
    update_group_info(group_id, data.get('group_name'),
                      data.get('description'), data.get('avatar_path'))
    return jsonify({'success': True})


@app.route('/group_avatar/<int:group_id>', methods=['POST'])
def upload_group_avatar(group_id):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    if 'avatar' not in request.files:
        return jsonify({'success': False}), 400
    file = request.files['avatar']
    filename = secure_filename(
        f"group_{group_id}_{uuid.uuid4()}_{file.filename}")
    file.save(os.path.join(AVATAR_FOLDER, filename))
    avatar_path = f'/uploads/avatars/{filename}'
    update_group_info(group_id, avatar_path=avatar_path)
    return jsonify({'success': True, 'avatar_path': avatar_path})


@app.route('/invite/<int:group_id>')
def get_invite_route(group_id):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    code = generate_invite_code(group_id)
    return jsonify({'invite_code': code, 'invite_link': f'{request.host_url}join/{code}'})


@app.route('/invite/<int:group_id>/revoke', methods=['POST'])
def revoke_invite_route(group_id):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    code = revoke_invite_code(group_id)
    return jsonify({'invite_code': code, 'invite_link': f'{request.host_url}join/{code}'})


@app.route('/join/<code>')
def join_invite_route(code):
    if 'username' not in session:
        return redirect('/')
    group_id, msg = join_by_invite(code, session['username'])
    if group_id:
        return redirect(f'/chat.html#group_{group_id}')
    return f'<h3>{msg}</h3><a href="/">На главную</a>', 400


@app.route('/search_global')
def search_global_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    query = request.args.get('query', '').strip()
    if len(query) < 2:
        return jsonify([])
    return jsonify(search_global(query, session['username']))


# ─── Shared media API ───

@app.route('/poll/<int:poll_id>')
def get_poll_route(poll_id):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    poll_data = get_poll(poll_id)
    if poll_data:
        return jsonify(poll_data)
    return jsonify({'error': 'Not found'}), 404


@app.route('/shared_stats/<username>')
def shared_stats_route(username):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(get_shared_stats(session['username'], username))


@app.route('/shared_media/<username>')
def shared_media_route(username):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    media_type = request.args.get('type', 'photos')
    return jsonify(get_shared_media(session['username'], username, media_type))


@app.route('/shared_groups/<username>')
def shared_groups_route(username):
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(get_shared_groups(session['username'], username))


# ─── SocketIO Events ───

@socketio.on('connect')
def handle_connect(auth=None):
    if 'username' in session:
        try:
            join_room(session['username'])
            update_user_activity(session['username'])
        except Exception as e:
            app.logger.error(
                f"Error joining room for {session['username']}: {e}")


@socketio.on('heartbeat')
def handle_heartbeat():
    if 'username' in session:
        update_user_activity(session['username'])


@socketio.on('get_chats')
def handle_get_chats():
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    update_user_activity(session['username'])
    emit('chats_loaded', get_chats(session['username']))


@socketio.on('load_messages')
def handle_load_messages(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    update_user_activity(session['username'])
    messages = get_messages(
        session['username'], data.get('recipient'), data.get('group_id'))
    # Attach reactions
    msg_ids = [m['id'] for m in messages]
    reactions_map = get_reactions_bulk(msg_ids)
    for m in messages:
        m['reactions'] = reactions_map.get(m['id'], [])
        # Attach poll data if message has poll reference
        if m.get('file') and isinstance(m['file'], str) and m['file'].startswith('poll:'):
            try:
                pid = int(m['file'].split(':')[1])
                poll_data = get_poll(pid)
                if poll_data:
                    m['poll'] = poll_data
                else:
                    app.logger.warning(
                        f"Poll {pid} not found for message {m['id']}")
            except Exception as e:
                app.logger.error(
                    f"Error loading poll for message {m['id']}: {e}")
    emit('messages_loaded', messages)


@socketio.on('send_message')
def handle_send_message(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    sender = session['username']
    recipient = data.get('recipient')
    group_id = data.get('group_id')
    message = data.get('message')
    file = data.get('file')
    forwarded_from = data.get('forwarded_from')
    reply_to_id = data.get('reply_to_id')
    sticker = data.get('sticker', False)
    timestamp = data.get('timestamp') or datetime.utcnow().isoformat() + 'Z'

    if group_id:
        group_info = get_group_members(group_id)
        if group_info['admin_only_messages'] and not is_user_admin_or_creator(group_id, sender):
            emit(
                'error', {'message': 'Только администраторы могут отправлять сообщения'})
            return

    message_id = save_message(sender, recipient, group_id, message, file,
                              forwarded_from, reply_to_id, sticker)
    update_user_activity(sender)

    msg_data = {
        'id': message_id, 'sender': sender, 'message': message,
        'timestamp': timestamp, 'is_read': 0, 'file': file,
        'forwarded_from': forwarded_from, 'reply_to_id': reply_to_id, 'sticker': sticker
    }

    if group_id:
        msg_data.update({'recipient': None, 'group_id': group_id})
        for member in get_group_members(group_id)['members']:
            socketio.emit('receive_message', msg_data,
                          room=member['username'])
            socketio.emit('update_chats', {'recipient': member['username'], 'group_id': group_id},
                          room=member['username'])
    else:
        msg_data.update({'recipient': recipient, 'group_id': None})
        socketio.emit('receive_message', msg_data, room=recipient)
        socketio.emit('receive_message', msg_data, room=sender)
        socketio.emit('update_chats', {'recipient': recipient}, room=recipient)
        socketio.emit('update_chats', {'recipient': sender}, room=sender)


@socketio.on('mark_as_read')
def handle_mark_as_read(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    username = session['username']
    recipient = data.get('recipient')
    group_id = data.get('group_id')
    update_user_activity(username)
    mark_messages_as_read(recipient, username, group_id)
    socketio.emit('update_read_status', {
        'sender': username, 'recipient': recipient, 'group_id': group_id
    }, room=recipient if recipient else None)


@socketio.on('create_group')
def handle_create_group(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    group_name = data['group_name']
    members = data['members']
    creator = session['username']
    update_user_activity(creator)
    group_id = create_group(group_name, members + [creator], creator)
    for member in members + [creator]:
        socketio.emit('group_created', {
                      'group_id': group_id, 'group_name': group_name}, room=member)
        socketio.emit('update_chats', {
                      'recipient': member, 'group_id': group_id}, room=member)


@socketio.on('add_group_member')
def handle_add_group_member(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    group_id, username, creator = data['group_id'], data['username'], session['username']
    update_user_activity(creator)
    group_info = get_group_members(group_id)
    if group_info['creator'] != creator and not any(
            m['username'] == creator and m['is_admin'] for m in group_info['members']):
        emit('error', {'message': 'Only admins or creator can add members'})
        return
    if add_group_member(group_id, username):
        for member in group_info['members']:
            socketio.emit('members_updated', {
                          'group_id': group_id}, room=member['username'])
        socketio.emit('members_updated', {'group_id': group_id}, room=username)
        socketio.emit('group_created', {
                      'group_id': group_id, 'group_name': group_info['group_name']}, room=username)


@socketio.on('remove_group_member')
def handle_remove_group_member(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    group_id, username, creator = data['group_id'], data['username'], session['username']
    update_user_activity(creator)
    group_info = get_group_members(group_id)
    if group_info['creator'] != creator and not any(
            m['username'] == creator and m['is_admin'] for m in group_info['members']):
        emit('error', {
             'message': 'Только администраторы или владелец могут удалять пользователей'})
        return
    if remove_group_member(group_id, username):
        for member in group_info['members']:
            socketio.emit('members_updated', {
                          'group_id': group_id}, room=member['username'])
        socketio.emit('members_updated', {'group_id': group_id}, room=username)


@socketio.on('get_group_members')
def handle_get_group_members(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    group_id = data['group_id']
    update_user_activity(session['username'])
    group_info = get_group_members(group_id)
    emit('members_loaded', {
        'group_id': group_id, 'members': group_info['members'],
        'creator': group_info['creator'], 'admin_only_messages': group_info['admin_only_messages']
    })


@socketio.on('set_admin_only_messages')
def handle_set_admin_only_messages(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    group_id, enabled, creator = data['group_id'], data['enabled'], session['username']
    update_user_activity(creator)
    group_info = get_group_members(group_id)
    if group_info['creator'] != creator and not any(
            m['username'] == creator and m['is_admin'] for m in group_info['members']):
        emit('error', {'message': 'Only admins or creator can change settings'})
        return
    set_admin_only_messages(group_id, enabled)
    for member in group_info['members']:
        socketio.emit('members_updated', {
                      'group_id': group_id}, room=member['username'])


@socketio.on('appoint_admin')
def handle_appoint_admin(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    group_id, username, creator = data['group_id'], data['username'], session['username']
    permissions = data.get('permissions')
    update_user_activity(creator)
    group_info = get_group_members(group_id)
    if group_info['creator'] != creator and not any(
            m['username'] == creator and m['is_admin'] and 'add_admins' in (
                m.get('permissions') or '')
            for m in group_info['members']):
        emit('error', {'message': 'Недостаточно прав'})
        return
    if appoint_admin(group_id, username, permissions):
        for member in group_info['members']:
            socketio.emit('members_updated', {
                          'group_id': group_id}, room=member['username'])


@socketio.on('update_permissions')
def handle_update_permissions(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    group_id = data['group_id']
    username = data['username']
    permissions = data.get('permissions', [])
    requester = session['username']
    update_user_activity(requester)
    group_info = get_group_members(group_id)
    if group_info['creator'] != requester and not any(
            m['username'] == requester and m['is_admin'] and 'add_admins' in (
                m.get('permissions') or '')
            for m in group_info['members']):
        emit('error', {'message': 'Недостаточно прав'})
        return
    if update_admin_permissions(group_id, username, permissions):
        for member in group_info['members']:
            socketio.emit('members_updated', {
                          'group_id': group_id}, room=member['username'])


@socketio.on('set_member_nickname')
def handle_set_member_nickname(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    group_id = data['group_id']
    username = data['username']
    nickname = data.get('nickname', '')
    requester = session['username']
    update_user_activity(requester)
    group_info = get_group_members(group_id)
    # Только создатель или админ может ставить теги
    if group_info['creator'] != requester and not any(
            m['username'] == requester and m['is_admin']
            for m in group_info['members']):
        emit('error', {'message': 'Недостаточно прав'})
        return
    if set_member_nickname(group_id, username, nickname):
        for member in group_info['members']:
            socketio.emit('members_updated', {
                          'group_id': group_id}, room=member['username'])


@socketio.on('revoke_admin')
def handle_revoke_admin(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    group_id, username, creator = data['group_id'], data['username'], session['username']
    update_user_activity(creator)
    group_info = get_group_members(group_id)
    if group_info['creator'] != creator:
        emit(
            'error', {'message': 'Только владелец может удалять администраторов'})
        return
    if revoke_admin(group_id, username):
        for member in group_info['members']:
            socketio.emit('members_updated', {
                          'group_id': group_id}, room=member['username'])


@socketio.on('delete_message')
def handle_delete_message(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    update_user_activity(session['username'])
    if delete_message(data['message_id']):
        socketio.emit('message_deleted', {'message_id': data['message_id']})


@socketio.on('forward_message')
def handle_forward_message(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    sender = session['username']
    new_recipients = data['new_recipients']
    message = data['message']
    file = data['file']
    forwarded_from = data['forwarded_from']
    sticker = data.get('sticker', False)
    timestamp = datetime.utcnow().isoformat() + 'Z'
    update_user_activity(sender)

    for recipient in new_recipients:
        if recipient.startswith('group_'):
            group_id = int(recipient.split('_')[1])
            group_info = get_group_members(group_id)
            if group_info['admin_only_messages'] and not is_user_admin_or_creator(group_id, sender):
                emit(
                    'error', {'message': f'Only admins can send messages in group {group_id}'})
                continue
            message_id = save_message(
                sender, None, group_id, message, file, forwarded_from, None, sticker)
            for member in group_info['members']:
                if member['username'] != sender:
                    socketio.emit('receive_message', {
                        'id': message_id, 'sender': sender, 'recipient': None,
                        'group_id': group_id, 'message': message, 'timestamp': timestamp,
                        'is_read': 0, 'file': file, 'forwarded_from': forwarded_from,
                        'reply_to_id': None, 'sticker': sticker
                    }, room=member['username'])
                    socketio.emit('update_chats', {
                        'recipient': member['username'], 'group_id': group_id
                    }, room=member['username'])
        else:
            message_id = save_message(
                sender, recipient, None, message, file, forwarded_from, None, sticker)
            msg_data = {
                'id': message_id, 'sender': sender, 'recipient': recipient,
                'group_id': None, 'message': message, 'timestamp': timestamp,
                'is_read': 0, 'file': file, 'forwarded_from': forwarded_from,
                'reply_to_id': None, 'sticker': sticker
            }
            socketio.emit('receive_message', msg_data, room=recipient)
            socketio.emit('receive_message', msg_data, room=sender)
            socketio.emit('update_chats', {
                          'recipient': recipient}, room=recipient)
            socketio.emit('update_chats', {'recipient': sender}, room=sender)


# ─── Scheduled messages ───

@socketio.on('schedule_message')
def handle_schedule_message(data):
    if 'username' not in session:
        return
    sender = session['username']
    recipient = data.get('recipient')
    group_id = data.get('group_id')
    message = data.get('message', '').strip()
    file = data.get('file')
    scheduled_at = data.get('scheduled_at')
    if not message or not scheduled_at:
        emit('error', {'message': 'Укажите сообщение и время'})
        return
    sid = create_scheduled_message(
        sender, recipient, group_id, message, file, scheduled_at)
    emit('scheduled_created', {
         'id': sid, 'message': message, 'scheduled_at': scheduled_at})


@socketio.on('get_scheduled')
def handle_get_scheduled(data):
    if 'username' not in session:
        return
    msgs = get_scheduled_messages(
        session['username'], data.get('recipient'), data.get('group_id'))
    emit('scheduled_loaded', msgs)


@socketio.on('delete_scheduled')
def handle_delete_scheduled(data):
    if 'username' not in session:
        return
    delete_scheduled_message(data.get('id'), session['username'])
    emit('scheduled_deleted', {'id': data.get('id')})


def _process_scheduled_messages():
    """Отправляет запланированные сообщения, время которых наступило."""
    due = get_due_scheduled_messages()
    for sm in due:
        timestamp = datetime.utcnow().isoformat() + 'Z'
        message_id = save_message(sm['sender'], sm['recipient'], sm['group_id'],
                                  sm['message'], sm['file'], None, None, False)
        msg_data = {
            'id': message_id, 'sender': sm['sender'], 'message': sm['message'],
            'timestamp': timestamp, 'is_read': 0, 'file': sm['file'],
            'forwarded_from': None, 'reply_to_id': None, 'sticker': False,
            'recipient': sm['recipient'], 'group_id': sm['group_id']
        }
        if sm['group_id']:
            for member in get_group_members(sm['group_id'])['members']:
                socketio.emit('receive_message', msg_data,
                              room=member['username'])
                socketio.emit('update_chats', {'recipient': member['username'], 'group_id': sm['group_id']},
                              room=member['username'])
        else:
            socketio.emit('receive_message', msg_data, room=sm['recipient'])
            socketio.emit('receive_message', msg_data, room=sm['sender'])
            socketio.emit('update_chats', {
                          'recipient': sm['recipient']}, room=sm['recipient'])
            socketio.emit('update_chats', {
                          'recipient': sm['sender']}, room=sm['sender'])
        mark_scheduled_sent(sm['id'])


# ─── Typing indicator ───

@socketio.on('typing')
def handle_typing(data):
    if 'username' not in session:
        return
    username = session['username']
    group_id = data.get('group_id')
    recipient = data.get('recipient')
    if group_id:
        for member in get_group_members(group_id)['members']:
            if member['username'] != username:
                socketio.emit('user_typing', {'username': username, 'group_id': group_id},
                              room=member['username'])
    elif recipient:
        socketio.emit('user_typing', {'username': username, 'recipient': recipient},
                      room=recipient)


@socketio.on('stop_typing')
def handle_stop_typing(data):
    if 'username' not in session:
        return
    username = session['username']
    group_id = data.get('group_id')
    recipient = data.get('recipient')
    if group_id:
        for member in get_group_members(group_id)['members']:
            if member['username'] != username:
                socketio.emit('user_stop_typing', {'username': username, 'group_id': group_id},
                              room=member['username'])
    elif recipient:
        socketio.emit('user_stop_typing', {'username': username, 'recipient': recipient},
                      room=recipient)


# ─── Edit message ───

@socketio.on('edit_message')
def handle_edit_message(data):
    if 'username' not in session:
        return
    sender = session['username']
    message_id = data.get('message_id')
    new_text = data.get('new_text', '').strip()
    group_id = data.get('group_id')
    recipient = data.get('recipient')
    if not message_id or not new_text:
        return
    if edit_message(message_id, sender, new_text):
        payload = {'message_id': message_id, 'new_text': new_text,
                   'edited_at': datetime.utcnow().isoformat()}
        if group_id:
            for member in get_group_members(group_id)['members']:
                socketio.emit('message_edited', payload,
                              room=member['username'])
        else:
            socketio.emit('message_edited', payload, room=sender)
            if recipient:
                socketio.emit('message_edited', payload, room=recipient)


# ─── Search messages ───

@socketio.on('search_messages')
def handle_search_messages(data):
    if 'username' not in session:
        return
    username = session['username']
    query = data.get('query', '').strip()
    group_id = data.get('group_id')
    recipient = data.get('recipient')
    if not query or len(query) < 2:
        emit('search_results', [])
        return
    results = search_messages_in_chat(username, query, recipient, group_id)
    emit('search_results', results)


# ─── Pinned messages ───

@socketio.on('pin_message')
def handle_pin_message(data):
    if 'username' not in session:
        return
    username = session['username']
    message_id = data.get('message_id')
    group_id = data.get('group_id')
    recipient = data.get('recipient')
    if not message_id:
        return

    if group_id:
        chat_type, chat_id = 'group', str(group_id)
    elif recipient:
        chat_type = 'direct'
        chat_id = get_direct_chat_id(username, recipient)
    else:
        return

    pin_message(chat_type, chat_id, message_id, username)
    pinned = get_pinned_message(chat_type, chat_id)
    payload = {'group_id': group_id, 'recipient': recipient, 'pinned': pinned}

    if group_id:
        for member in get_group_members(group_id)['members']:
            socketio.emit('message_pinned', payload, room=member['username'])
    else:
        socketio.emit('message_pinned', payload, room=username)
        socketio.emit('message_pinned', payload, room=recipient)


@socketio.on('unpin_message')
def handle_unpin_message(data):
    if 'username' not in session:
        return
    username = session['username']
    group_id = data.get('group_id')
    recipient = data.get('recipient')

    if group_id:
        chat_type, chat_id = 'group', str(group_id)
    elif recipient:
        chat_type = 'direct'
        chat_id = get_direct_chat_id(username, recipient)
    else:
        return

    unpin_message(chat_type, chat_id)
    payload = {'group_id': group_id, 'recipient': recipient, 'pinned': None}

    if group_id:
        for member in get_group_members(group_id)['members']:
            socketio.emit('message_pinned', payload, room=member['username'])
    else:
        socketio.emit('message_pinned', payload, room=username)
        socketio.emit('message_pinned', payload, room=recipient)


@socketio.on('get_pinned')
def handle_get_pinned(data):
    if 'username' not in session:
        return
    username = session['username']
    group_id = data.get('group_id')
    recipient = data.get('recipient')

    if group_id:
        chat_type, chat_id = 'group', str(group_id)
    elif recipient:
        chat_type = 'direct'
        chat_id = get_direct_chat_id(username, recipient)
    else:
        return

    pinned = get_pinned_message(chat_type, chat_id)
    emit('pinned_loaded', {'group_id': group_id,
         'recipient': recipient, 'pinned': pinned})


# ─── Reactions ───

@socketio.on('toggle_reaction')
def handle_toggle_reaction(data):
    if 'username' not in session:
        return
    message_id = data.get('message_id')
    emoji = data.get('emoji')
    if not message_id or not emoji:
        return
    username = session['username']
    result = toggle_reaction(message_id, username, emoji)
    reactions = get_reactions(message_id)
    # Broadcast to relevant users
    payload = {'message_id': message_id, 'reactions': reactions}
    grp_id = data.get('group_id')
    if grp_id:
        for member in get_group_members(grp_id)['members']:
            socketio.emit('reactions_updated', payload,
                          room=member['username'])
    else:
        recipient = data.get('recipient')
        if recipient:
            socketio.emit('reactions_updated', payload, room=recipient)
            socketio.emit('reactions_updated', payload, room=username)


# ─── Polls / Votes / Quizzes ───

@socketio.on('create_poll')
def handle_create_poll(data):
    if 'username' not in session:
        emit('error', {'message': 'Unauthorized'})
        return
    creator = session['username']
    group_id = data.get('group_id')
    question = data.get('question', '').strip()
    options = data.get('options', [])
    poll_type = data.get('poll_type', 'poll')  # poll | quiz
    is_anonymous = data.get('is_anonymous', False)
    allows_multiple = data.get('allows_multiple', False)
    correct_option = data.get('correct_option')

    if not question or len(options) < 2:
        emit('error', {'message': 'Нужен вопрос и минимум 2 варианта'})
        return

    poll_id = create_poll(group_id, creator, question, options, poll_type,
                          is_anonymous, allows_multiple, correct_option)
    poll_data = get_poll(poll_id)

    # Send as a special message with poll:ID in file field
    timestamp = datetime.utcnow().isoformat() + 'Z'
    msg_text = f'📊 {question}'
    poll_ref = f'poll:{poll_id}'
    message_id = save_message(creator, None, group_id,
                              msg_text, poll_ref, None, None, False)

    msg_data = {
        'id': message_id, 'sender': creator, 'message': msg_text,
        'timestamp': timestamp, 'is_read': 0, 'file': poll_ref,
        'forwarded_from': None, 'reply_to_id': None, 'sticker': False,
        'recipient': None, 'group_id': group_id,
        'poll': poll_data
    }

    if group_id:
        for member in get_group_members(group_id)['members']:
            socketio.emit('receive_message', msg_data, room=member['username'])
            socketio.emit('update_chats', {'recipient': member['username'], 'group_id': group_id},
                          room=member['username'])
    update_user_activity(creator)


@socketio.on('vote_poll')
def handle_vote_poll(data):
    if 'username' not in session:
        return
    poll_id = data.get('poll_id')
    option_id = data.get('option_id')
    username = session['username']
    if not poll_id or not option_id:
        return
    vote_poll(poll_id, option_id, username)
    poll_data = get_poll(poll_id)
    if poll_data:
        group_id = poll_data['group_id']
        if group_id:
            for member in get_group_members(group_id)['members']:
                socketio.emit('poll_updated', poll_data,
                              room=member['username'])


@socketio.on('retract_vote')
def handle_retract_vote(data):
    if 'username' not in session:
        return
    poll_id = data.get('poll_id')
    option_id = data.get('option_id')
    username = session['username']
    if not poll_id or not option_id:
        return
    retract_vote(poll_id, option_id, username)
    poll_data = get_poll(poll_id)
    if poll_data:
        group_id = poll_data['group_id']
        if group_id:
            for member in get_group_members(group_id)['members']:
                socketio.emit('poll_updated', poll_data,
                              room=member['username'])


# ─── WebRTC Signaling ───

@socketio.on('call_offer')
def handle_call_offer(data):
    """Relay WebRTC offer from caller to callee and record call in DB."""
    if 'username' not in session:
        return
    caller = session['username']
    callee = data.get('to')
    if not callee:
        return
    call_type = data.get('call_type', 'audio')
    cid = call_start(caller, callee, call_type)
    socketio.emit('call_offer', {
        'from': caller,
        'call_type': call_type,
        'sdp': data.get('sdp'),
        'call_id': cid,
    }, room=callee)
    # Send call_id back to caller so both sides know it
    emit('call_started', {'call_id': cid})


@socketio.on('call_answer')
def handle_call_answer(data):
    """Relay WebRTC answer from callee to caller and mark call as answered."""
    if 'username' not in session:
        return
    callee = session['username']
    caller = data.get('to')
    cid = data.get('call_id')
    if not caller:
        return
    if cid:
        call_answered(cid)
    socketio.emit('call_answer', {
        'from': callee,
        'sdp': data.get('sdp'),
        'call_id': cid,
    }, room=caller)


@socketio.on('call_ice')
def handle_call_ice(data):
    """Relay ICE candidate between peers."""
    if 'username' not in session:
        return
    socketio.emit('call_ice', {
        'from': session['username'],
        'candidate': data.get('candidate'),
    }, room=data.get('to'))


@socketio.on('call_reject')
def handle_call_reject(data):
    if 'username' not in session:
        return
    cid = data.get('call_id')
    if cid:
        call_finish(cid, 'rejected')
    socketio.emit('call_reject', {
                  'from': session['username'], 'call_id': cid}, room=data.get('to'))


@socketio.on('call_end')
def handle_call_end(data):
    if 'username' not in session:
        return
    cid = data.get('call_id')
    if cid:
        call_finish(cid, 'completed')
    socketio.emit(
        'call_end', {'from': session['username'], 'call_id': cid}, room=data.get('to'))


@socketio.on('call_busy')
def handle_call_busy(data):
    if 'username' not in session:
        return
    cid = data.get('call_id')
    if cid:
        call_finish(cid, 'missed')
    socketio.emit(
        'call_busy', {'from': session['username'], 'call_id': cid}, room=data.get('to'))


# ─── Call history API ───

@app.route('/call_history')
def call_history_route():
    if 'username' not in session:
        return jsonify({'error': 'Unauthorized'}), 401
    username = session['username']
    peer = request.args.get('peer')
    if peer:
        return jsonify(get_call_history_for_pair(username, peer))
    # All calls for current user
    conn = __import__('sqlite3').connect('messenger.db', timeout=10)
    c = conn.cursor()
    c.execute('''
        SELECT id, caller, callee, call_type, status, started_at, duration_sec
        FROM call_history
        WHERE caller=? OR callee=?
        ORDER BY started_at DESC LIMIT 100
    ''', (username, username))
    rows = c.fetchall()
    conn.close()
    return jsonify([
        {'id': r[0], 'caller': r[1], 'callee': r[2], 'call_type': r[3],
         'status': r[4], 'started_at': r[5], 'duration_sec': r[6] or 0}
        for r in rows
    ])


# ─── SSL (self-signed cert для HTTPS / MediaDevices API) ───

def _get_ssl_context():
    """
    Генерирует самоподписанный сертификат при первом запуске и возвращает
    ssl.SSLContext. Это нужно чтобы браузер разрешил navigator.mediaDevices
    (camera/mic) — API доступно только на HTTPS или localhost.
    """
    import ssl
    import datetime
    import ipaddress
    from cryptography import x509
    from cryptography.x509.oid import NameOID
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa

    cert_file = os.path.join(os.path.dirname(__file__), 'ssl_cert.pem')
    key_file = os.path.join(os.path.dirname(__file__), 'ssl_key.pem')

    if not (os.path.exists(cert_file) and os.path.exists(key_file)):
        app.logger.info('Generating self-signed SSL certificate...')
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

        # Пробуем определить IP машины для SAN
        import socket as _socket
        try:
            local_ip = _socket.gethostbyname(_socket.gethostname())
        except Exception:
            local_ip = '127.0.0.1'

        san_list = [
            x509.DNSName('localhost'),
            x509.IPAddress(ipaddress.IPv4Address('127.0.0.1')),
        ]
        if local_ip != '127.0.0.1':
            try:
                san_list.append(x509.IPAddress(
                    ipaddress.IPv4Address(local_ip)))
            except Exception:
                pass

        subject = issuer = x509.Name(
            [x509.NameAttribute(NameOID.COMMON_NAME, 'messenger-local')])
        cert = (
            x509.CertificateBuilder()
            .subject_name(subject)
            .issuer_name(issuer)
            .public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(datetime.datetime.utcnow())
            .not_valid_after(datetime.datetime.utcnow() + datetime.timedelta(days=3650))
            .add_extension(x509.SubjectAlternativeName(san_list), critical=False)
            .sign(key, hashes.SHA256())
        )

        with open(cert_file, 'wb') as f:
            f.write(cert.public_bytes(serialization.Encoding.PEM))
        with open(key_file, 'wb') as f:
            f.write(key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.TraditionalOpenSSL,
                serialization.NoEncryption(),
            ))
        app.logger.info(f'SSL certificate saved: {cert_file}')

    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(cert_file, key_file)
    return ctx


# ─── Entry Point ───

if __name__ == '__main__':
    ssl_ctx = _get_ssl_context()

    # Background scheduler for scheduled messages
    import threading
    import time as _time

    def _scheduler_loop():
        while True:
            _time.sleep(15)
            try:
                with app.app_context():
                    _process_scheduled_messages()
            except Exception as e:
                app.logger.error(f"Scheduler error: {e}")
    _sched_thread = threading.Thread(target=_scheduler_loop, daemon=True)
    _sched_thread.start()

    print(f'\n  Messenger запущен: https://{HOST}:{PORT}')
    print('  Браузер покажет предупреждение о сертификате — нажмите "Дополнительно" → "Перейти"\n')
    socketio.run(app, host=HOST, port=PORT, debug=DEBUG,
                 use_reloader=False, ssl_context=ssl_ctx)
