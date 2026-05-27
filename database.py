import sqlite3
from datetime import datetime
import logging
import re
from config import DB_PATH
from crypto_utils import hash_password, verify_password, is_bcrypt_hash, encrypt_message, decrypt_message, get_server_key

logging.basicConfig(level=logging.DEBUG)

PHONE_REGEX = re.compile(r'^\+7\d{10}$')


def _connect():
    return sqlite3.connect(DB_PATH, timeout=10)


def init_db():
    conn = _connect()
    c = conn.cursor()
    c.execute('''CREATE TABLE IF NOT EXISTS users (
        username TEXT PRIMARY KEY,
        phone TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        is_admin INTEGER DEFAULT 0,
        is_banned INTEGER DEFAULT 0,
        ban_reason TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        last_active TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS user_profiles (
        username TEXT PRIMARY KEY,
        full_name TEXT,
        bio TEXT,
        birthday TEXT,
        position TEXT,
        department TEXT,
        email TEXT,
        phone_number TEXT,
        avatar_path TEXT,
        FOREIGN KEY (username) REFERENCES users(username)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reporter TEXT NOT NULL,
        reported_user TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT DEFAULT 'pending',
        admin_comment TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        resolved_at TIMESTAMP,
        FOREIGN KEY(reporter) REFERENCES users(username),
        FOREIGN KEY(reported_user) REFERENCES users(username)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS groups (
        group_id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_name TEXT NOT NULL,
        creator TEXT NOT NULL,
        admin_only_messages INTEGER DEFAULT 0,
        FOREIGN KEY(creator) REFERENCES users(username)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS group_members (
        group_id INTEGER,
        username TEXT,
        is_admin INTEGER DEFAULT 0,
        PRIMARY KEY (group_id, username),
        FOREIGN KEY(group_id) REFERENCES groups(group_id),
        FOREIGN KEY(username) REFERENCES users(username)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sender TEXT,
        recipient TEXT,
        group_id INTEGER,
        message TEXT,
        timestamp TEXT,
        is_read INTEGER DEFAULT 0,
        file TEXT,
        is_deleted INTEGER DEFAULT 0,
        forwarded_from TEXT,
        reply_to_id INTEGER,
        sticker INTEGER DEFAULT 0,
        FOREIGN KEY(sender) REFERENCES users(username),
        FOREIGN KEY(recipient) REFERENCES users(username),
        FOREIGN KEY(group_id) REFERENCES groups(group_id),
        FOREIGN KEY(reply_to_id) REFERENCES messages(id)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS contacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        contact_username TEXT NOT NULL,
        nickname TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(owner, contact_username),
        FOREIGN KEY(owner) REFERENCES users(username),
        FOREIGN KEY(contact_username) REFERENCES users(username)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS stories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        image_path TEXT NOT NULL,
        caption TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMP,
        FOREIGN KEY(username) REFERENCES users(username)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS user_avatars (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        avatar_path TEXT NOT NULL,
        is_active INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(username) REFERENCES users(username)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS user_blocks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        blocker TEXT NOT NULL,
        blocked TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(blocker, blocked),
        FOREIGN KEY(blocker) REFERENCES users(username),
        FOREIGN KEY(blocked) REFERENCES users(username)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS call_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        caller TEXT NOT NULL,
        callee TEXT NOT NULL,
        call_type TEXT DEFAULT 'audio',
        status TEXT DEFAULT 'calling',
        started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        answered_at TIMESTAMP,
        ended_at TIMESTAMP,
        duration_sec INTEGER DEFAULT 0,
        FOREIGN KEY(caller) REFERENCES users(username),
        FOREIGN KEY(callee) REFERENCES users(username)
    )''')
    # ─── Reactions ───
    c.execute('''CREATE TABLE IF NOT EXISTS message_reactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        emoji TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(message_id, username, emoji),
        FOREIGN KEY(message_id) REFERENCES messages(id),
        FOREIGN KEY(username) REFERENCES users(username)
    )''')
    # ─── Polls / Votes / Quizzes ───
    c.execute('''CREATE TABLE IF NOT EXISTS polls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER,
        creator TEXT NOT NULL,
        question TEXT NOT NULL,
        poll_type TEXT DEFAULT 'poll',
        is_anonymous INTEGER DEFAULT 0,
        allows_multiple INTEGER DEFAULT 0,
        correct_option INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(group_id) REFERENCES groups(group_id),
        FOREIGN KEY(creator) REFERENCES users(username)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS poll_options (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        poll_id INTEGER NOT NULL,
        option_text TEXT NOT NULL,
        option_index INTEGER NOT NULL,
        FOREIGN KEY(poll_id) REFERENCES polls(id)
    )''')
    c.execute('''CREATE TABLE IF NOT EXISTS poll_votes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        poll_id INTEGER NOT NULL,
        option_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(poll_id, option_id, username),
        FOREIGN KEY(poll_id) REFERENCES polls(id),
        FOREIGN KEY(option_id) REFERENCES poll_options(id),
        FOREIGN KEY(username) REFERENCES users(username)
    )''')
    # ─── Pinned messages ───
    c.execute('''CREATE TABLE IF NOT EXISTS pinned_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_type TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        message_id INTEGER NOT NULL,
        pinned_by TEXT NOT NULL,
        pinned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(message_id) REFERENCES messages(id),
        FOREIGN KEY(pinned_by) REFERENCES users(username)
    )''')
    # ─── Scheduled messages ───
    c.execute('''CREATE TABLE IF NOT EXISTS scheduled_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sender TEXT NOT NULL,
        recipient TEXT,
        group_id INTEGER,
        message TEXT,
        file TEXT,
        scheduled_at TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        sent INTEGER DEFAULT 0,
        FOREIGN KEY(sender) REFERENCES users(username)
    )''')
    # Миграция: добавляем новые колонки если их нет
    try:
        c.execute('ALTER TABLE users ADD COLUMN phone TEXT')
    except sqlite3.OperationalError:
        pass
    try:
        c.execute('ALTER TABLE users ADD COLUMN is_admin INTEGER DEFAULT 0')
    except sqlite3.OperationalError:
        pass
    try:
        c.execute('ALTER TABLE users ADD COLUMN is_banned INTEGER DEFAULT 0')
    except sqlite3.OperationalError:
        pass
    try:
        c.execute('ALTER TABLE users ADD COLUMN ban_reason TEXT')
    except sqlite3.OperationalError:
        pass
    try:
        c.execute(
            'ALTER TABLE users ADD COLUMN created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP')
    except sqlite3.OperationalError:
        pass
    try:
        c.execute('ALTER TABLE user_profiles ADD COLUMN bio TEXT')
    except sqlite3.OperationalError:
        pass
    try:
        c.execute('ALTER TABLE user_profiles ADD COLUMN birthday TEXT')
    except sqlite3.OperationalError:
        pass
    # Миграция: permissions и nickname для участников группы
    try:
        c.execute(
            "ALTER TABLE group_members ADD COLUMN permissions TEXT DEFAULT ''")
    except sqlite3.OperationalError:
        pass
    try:
        c.execute("ALTER TABLE group_members ADD COLUMN nickname TEXT")
    except sqlite3.OperationalError:
        pass
    try:
        c.execute("ALTER TABLE messages ADD COLUMN edited_at TIMESTAMP")
    except sqlite3.OperationalError:
        pass
    # Group description, avatar, invite link
    try:
        c.execute("ALTER TABLE groups ADD COLUMN description TEXT DEFAULT ''")
    except sqlite3.OperationalError:
        pass
    try:
        c.execute("ALTER TABLE groups ADD COLUMN avatar_path TEXT")
    except sqlite3.OperationalError:
        pass
    try:
        c.execute("ALTER TABLE groups ADD COLUMN invite_code TEXT")
    except sqlite3.OperationalError:
        pass
    # ─── Settings table (LDAP, timezone, registration) ───
    c.execute('''CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT
    )''')
    conn.commit()
    conn.close()


def validate_phone(phone):
    return bool(PHONE_REGEX.match(phone))


def register_user(username, phone, password):
    if not validate_phone(phone):
        return False, 'Неверный формат номера. Используйте +7XXXXXXXXXX'
    if len(password) < 6:
        return False, 'Пароль минимум 6 символов'
    conn = _connect()
    c = conn.cursor()
    try:
        c.execute('SELECT username FROM users WHERE phone = ?', (phone,))
        if c.fetchone():
            return False, 'Этот номер телефона уже зарегистрирован'
        hashed = hash_password(password)
        c.execute('INSERT INTO users (username, phone, password, last_active, created_at) VALUES (?, ?, ?, ?, ?)',
                  (username, phone, hashed, datetime.utcnow(), datetime.utcnow()))
        c.execute(
            'INSERT INTO user_profiles (username, phone_number) VALUES (?, ?)', (username, phone))
        conn.commit()
        return True, 'OK'
    except sqlite3.IntegrityError:
        return False, 'Имя пользователя уже занято'
    finally:
        conn.close()


def login_user(phone, password):
    conn = _connect()
    c = conn.cursor()
    c.execute(
        'SELECT username, password, is_banned, ban_reason FROM users WHERE phone = ?', (phone,))
    result = c.fetchone()
    if not result:
        conn.close()
        return None, 'Пользователь не найден'
    if result[2]:
        conn.close()
        return None, f'Аккаунт заблокирован: {result[3] or "Нарушение правил"}'
    stored_pw = result[1]
    # Support both bcrypt hashes and legacy plaintext (auto-migrate)
    if is_bcrypt_hash(stored_pw):
        if not verify_password(password, stored_pw):
            conn.close()
            return None, 'Неверный пароль'
    else:
        # Legacy plaintext comparison
        if stored_pw != password:
            conn.close()
            return None, 'Неверный пароль'
        # Auto-migrate to bcrypt
        hashed = hash_password(password)
        c.execute('UPDATE users SET password=? WHERE username=?',
                  (hashed, result[0]))
    c.execute('UPDATE users SET last_active = ? WHERE username = ?',
              (datetime.utcnow(), result[0]))
    conn.commit()
    conn.close()
    return result[0], 'OK'


def update_last_active(username):
    conn = _connect()
    c = conn.cursor()
    c.execute('UPDATE users SET last_active = ? WHERE username = ?',
              (datetime.utcnow(), username))
    conn.commit()
    conn.close()


def get_user_status(username):
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT last_active FROM users WHERE username = ?', (username,))
    result = c.fetchone()
    conn.close()
    if result and result[0]:
        try:
            last_active = datetime.fromisoformat(
                str(result[0]).replace('Z', '+00:00'))
            return (datetime.utcnow() - last_active).total_seconds() < 60
        except Exception:
            return False
    return False


def search_users(query, current_user):
    conn = _connect()
    c = conn.cursor()
    c.execute('''SELECT u.username FROM users u
        LEFT JOIN user_profiles p ON u.username = p.username
        WHERE (u.username LIKE ? OR p.full_name LIKE ? OR u.phone LIKE ?)
        AND u.username != ? AND u.is_banned = 0''',
              (f'%{query}%', f'%{query}%', f'%{query}%', current_user))
    users = [row[0] for row in c.fetchall()]
    conn.close()
    return users


def update_user_profile(username, full_name, bio, birthday, position, department, email, avatar_path):
    conn = _connect()
    c = conn.cursor()
    c.execute('''UPDATE user_profiles
        SET full_name=?, bio=?, birthday=?, position=?, department=?, email=?, avatar_path=?
        WHERE username=?''',
              (full_name, bio, birthday, position, department, email, avatar_path, username))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


def get_user_profile(username):
    conn = _connect()
    c = conn.cursor()
    c.execute('''SELECT p.full_name, p.bio, p.birthday, p.position, p.department,
        p.email, p.phone_number, p.avatar_path, u.phone, u.created_at, u.is_banned
        FROM user_profiles p JOIN users u ON p.username = u.username
        WHERE p.username = ?''', (username,))
    row = c.fetchone()
    conn.close()
    if row:
        return {
            'full_name': row[0], 'bio': row[1], 'birthday': row[2],
            'position': row[3], 'department': row[4], 'email': row[5],
            'phone_number': row[6] or row[8], 'avatar_path': row[7],
            'phone': row[8], 'created_at': row[9], 'is_banned': row[10]
        }
    return None


def get_user_stats(username):
    """Статистика пользователя: сообщения, файлы, голосовые, группы"""
    conn = _connect()
    c = conn.cursor()
    c.execute(
        'SELECT COUNT(*) FROM messages WHERE sender=? AND is_deleted=0', (username,))
    total_messages = c.fetchone()[0]
    c.execute("SELECT COUNT(*) FROM messages WHERE sender=? AND is_deleted=0 AND file IS NOT NULL AND file != '' AND sticker=0",
              (username,))
    total_files = c.fetchone()[0]
    c.execute(
        "SELECT COUNT(*) FROM messages WHERE sender=? AND is_deleted=0 AND sticker=1", (username,))
    total_stickers = c.fetchone()[0]
    c.execute(
        'SELECT COUNT(DISTINCT group_id) FROM group_members WHERE username=?', (username,))
    total_groups = c.fetchone()[0]
    conn.close()
    return {
        'total_messages': total_messages, 'total_files': total_files,
        'total_stickers': total_stickers, 'total_groups': total_groups
    }


def get_shared_stats(user1, user2):
    """Статистика общих медиа между двумя пользователями."""
    conn = _connect()
    c = conn.cursor()
    pair_cond = "((sender=? AND recipient=?) OR (sender=? AND recipient=?)) AND group_id IS NULL AND is_deleted=0"
    params = (user1, user2, user2, user1)

    # Фото/видео
    c.execute(f"SELECT COUNT(*) FROM messages WHERE {pair_cond} AND file IS NOT NULL AND file != '' AND sticker=0 AND (file LIKE '%.jpg' OR file LIKE '%.jpeg' OR file LIKE '%.png' OR file LIKE '%.gif' OR file LIKE '%.webp' OR file LIKE '%.mp4' OR file LIKE '%.webm' OR file LIKE '%.mov')", params)
    total_photos = c.fetchone()[0]

    # Файлы (не медиа, не стикеры)
    c.execute(f"SELECT COUNT(*) FROM messages WHERE {pair_cond} AND file IS NOT NULL AND file != '' AND sticker=0 AND file NOT LIKE '%.jpg' AND file NOT LIKE '%.jpeg' AND file NOT LIKE '%.png' AND file NOT LIKE '%.gif' AND file NOT LIKE '%.webp' AND file NOT LIKE '%.mp4' AND file NOT LIKE '%.webm' AND file NOT LIKE '%.mov'", params)
    total_files = c.fetchone()[0]

    # Общие группы
    c.execute('''SELECT COUNT(*) FROM (
        SELECT gm1.group_id FROM group_members gm1
        JOIN group_members gm2 ON gm1.group_id = gm2.group_id
        WHERE gm1.username=? AND gm2.username=?)''', (user1, user2))
    total_groups = c.fetchone()[0]

    conn.close()
    return {'total_photos': total_photos, 'total_files': total_files, 'total_groups': total_groups}


def get_shared_media(user1, user2, media_type='photos', limit=100):
    """Возвращает общие медиа между двумя пользователями."""
    conn = _connect()
    c = conn.cursor()
    pair_cond = "((sender=? AND recipient=?) OR (sender=? AND recipient=?)) AND group_id IS NULL AND is_deleted=0"
    params = [user1, user2, user2, user1]

    if media_type == 'photos':
        c.execute(
            f"SELECT id, sender, file, timestamp FROM messages WHERE {pair_cond} AND file IS NOT NULL AND file != '' AND sticker=0 AND (file LIKE '%.jpg' OR file LIKE '%.jpeg' OR file LIKE '%.png' OR file LIKE '%.gif' OR file LIKE '%.webp' OR file LIKE '%.mp4' OR file LIKE '%.webm' OR file LIKE '%.mov') ORDER BY timestamp DESC LIMIT ?", params + [limit])
    elif media_type == 'files':
        c.execute(
            f"SELECT id, sender, file, message, timestamp FROM messages WHERE {pair_cond} AND file IS NOT NULL AND file != '' AND sticker=0 AND file NOT LIKE '%.jpg' AND file NOT LIKE '%.jpeg' AND file NOT LIKE '%.png' AND file NOT LIKE '%.gif' AND file NOT LIKE '%.webp' AND file NOT LIKE '%.mp4' AND file NOT LIKE '%.webm' AND file NOT LIKE '%.mov' ORDER BY timestamp DESC LIMIT ?", params + [limit])
    else:
        conn.close()
        return []

    rows = c.fetchall()
    conn.close()
    if media_type == 'photos':
        return [{'id': r[0], 'sender': r[1], 'file': r[2], 'timestamp': r[3]} for r in rows]
    else:
        return [{'id': r[0], 'sender': r[1], 'file': r[2], 'message': r[3], 'timestamp': r[4]} for r in rows]


def get_shared_groups(user1, user2):
    """Возвращает общие группы между двумя пользователями."""
    conn = _connect()
    c = conn.cursor()
    c.execute('''SELECT g.group_id, g.group_name FROM groups g
        JOIN group_members gm1 ON g.group_id = gm1.group_id
        JOIN group_members gm2 ON g.group_id = gm2.group_id
        WHERE gm1.username=? AND gm2.username=?''', (user1, user2))
    rows = c.fetchall()
    conn.close()
    return [{'group_id': r[0], 'group_name': r[1]} for r in rows]


# ─── Reports (жалобы) ───

def create_report(reporter, reported_user, reason):
    conn = _connect()
    c = conn.cursor()
    c.execute('INSERT INTO reports (reporter, reported_user, reason, created_at) VALUES (?, ?, ?, ?)',
              (reporter, reported_user, reason, datetime.utcnow()))
    conn.commit()
    conn.close()
    return True


def get_reports(status=None):
    conn = _connect()
    c = conn.cursor()
    if status:
        c.execute(
            'SELECT * FROM reports WHERE status=? ORDER BY created_at DESC', (status,))
    else:
        c.execute('SELECT * FROM reports ORDER BY created_at DESC')
    rows = c.fetchall()
    conn.close()
    return [{'id': r[0], 'reporter': r[1], 'reported_user': r[2], 'reason': r[3],
             'status': r[4], 'admin_comment': r[5], 'created_at': r[6], 'resolved_at': r[7]} for r in rows]


def resolve_report(report_id, admin_comment, action):
    conn = _connect()
    c = conn.cursor()
    c.execute('UPDATE reports SET status=?, admin_comment=?, resolved_at=? WHERE id=?',
              (action, admin_comment, datetime.utcnow(), report_id))
    if action == 'ban':
        c.execute('SELECT reported_user FROM reports WHERE id=?', (report_id,))
        user = c.fetchone()
        if user:
            c.execute('UPDATE users SET is_banned=1, ban_reason=? WHERE username=?',
                      (admin_comment or 'По жалобе', user[0]))
    conn.commit()
    conn.close()


# ─── Admin functions ───

def is_admin(username):
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT is_admin FROM users WHERE username=?', (username,))
    result = c.fetchone()
    conn.close()
    return result and result[0] == 1


def set_admin(username, value=True):
    conn = _connect()
    c = conn.cursor()
    c.execute('UPDATE users SET is_admin=? WHERE username=?',
              (1 if value else 0, username))
    conn.commit()
    conn.close()


def get_all_users():
    conn = _connect()
    c = conn.cursor()
    c.execute('''SELECT u.username, u.phone, u.is_admin, u.is_banned, u.ban_reason,
        u.created_at, u.last_active, p.full_name, p.avatar_path
        FROM users u LEFT JOIN user_profiles p ON u.username = p.username
        ORDER BY u.created_at DESC''')
    rows = c.fetchall()
    conn.close()
    return [{'username': r[0], 'phone': r[1], 'is_admin': r[2], 'is_banned': r[3],
             'ban_reason': r[4], 'created_at': r[5], 'last_active': r[6],
             'full_name': r[7], 'avatar_path': r[8]} for r in rows]


def ban_user(username, reason='Нарушение правил'):
    conn = _connect()
    c = conn.cursor()
    c.execute(
        'UPDATE users SET is_banned=1, ban_reason=? WHERE username=?', (reason, username))
    conn.commit()
    conn.close()


def unban_user(username):
    conn = _connect()
    c = conn.cursor()
    c.execute(
        'UPDATE users SET is_banned=0, ban_reason=NULL WHERE username=?', (username,))
    conn.commit()
    conn.close()


def delete_user(username):
    conn = _connect()
    c = conn.cursor()
    c.execute('DELETE FROM group_members WHERE username=?', (username,))
    c.execute('UPDATE messages SET is_deleted=1 WHERE sender=?', (username,))
    c.execute('DELETE FROM user_profiles WHERE username=?', (username,))
    c.execute('DELETE FROM users WHERE username=?', (username,))
    conn.commit()
    conn.close()


def get_admin_stats():
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT COUNT(*) FROM users')
    total_users = c.fetchone()[0]
    c.execute('SELECT COUNT(*) FROM users WHERE is_banned=1')
    banned_users = c.fetchone()[0]
    c.execute('SELECT COUNT(*) FROM messages WHERE is_deleted=0')
    total_messages = c.fetchone()[0]
    c.execute('SELECT COUNT(*) FROM groups')
    total_groups = c.fetchone()[0]
    c.execute("SELECT COUNT(*) FROM reports WHERE status='pending'")
    pending_reports = c.fetchone()[0]
    c.execute('SELECT COUNT(*) FROM reports')
    total_reports = c.fetchone()[0]
    conn.close()
    return {
        'total_users': total_users, 'banned_users': banned_users,
        'total_messages': total_messages, 'total_groups': total_groups,
        'pending_reports': pending_reports, 'total_reports': total_reports
    }


def get_all_groups():
    conn = _connect()
    c = conn.cursor()
    c.execute('''SELECT g.group_id, g.group_name, g.creator,
        (SELECT COUNT(*) FROM group_members WHERE group_id=g.group_id),
        (SELECT COUNT(*) FROM messages WHERE group_id=g.group_id AND is_deleted=0)
        FROM groups g ORDER BY g.group_id DESC''')
    rows = c.fetchall()
    conn.close()
    return [{'group_id': r[0], 'group_name': r[1], 'creator': r[2],
             'member_count': r[3], 'message_count': r[4]} for r in rows]


def delete_group_admin(group_id):
    conn = _connect()
    c = conn.cursor()
    c.execute('DELETE FROM group_members WHERE group_id=?', (group_id,))
    c.execute('UPDATE messages SET is_deleted=1 WHERE group_id=?', (group_id,))
    c.execute('DELETE FROM groups WHERE group_id=?', (group_id,))
    conn.commit()
    conn.close()


# ─── Stories ───

def add_story(username, image_path, caption='', duration_hours=24):
    conn = _connect()
    c = conn.cursor()
    from datetime import timedelta
    hours = duration_hours if duration_hours in (24, 48) else 24
    expires = datetime.utcnow() + timedelta(hours=hours)
    c.execute('INSERT INTO stories (username, image_path, caption, created_at, expires_at) VALUES (?,?,?,?,?)',
              (username, image_path, caption, datetime.utcnow(), expires))
    conn.commit()
    conn.close()
    return True


def get_stories():
    conn = _connect()
    c = conn.cursor()
    c.execute('''SELECT s.id, s.username, s.image_path, s.caption, s.created_at,
        p.full_name, p.avatar_path
        FROM stories s LEFT JOIN user_profiles p ON s.username=p.username
        WHERE s.expires_at > ? ORDER BY s.created_at DESC''', (datetime.utcnow(),))
    rows = c.fetchall()
    conn.close()
    grouped = {}
    for r in rows:
        u = r[1]
        if u not in grouped:
            grouped[u] = {'username': u, 'full_name': r[5],
                          'avatar_path': r[6], 'stories': []}
        grouped[u]['stories'].append(
            {'id': r[0], 'image_path': r[2], 'caption': r[3], 'created_at': r[4]})
    return list(grouped.values())


def get_user_stories(username):
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT id, image_path, caption, created_at FROM stories WHERE username=? AND expires_at > ? ORDER BY created_at DESC',
              (username, datetime.utcnow()))
    rows = c.fetchall()
    conn.close()
    return [{'id': r[0], 'image_path': r[1], 'caption': r[2], 'created_at': r[3]} for r in rows]


def delete_story(story_id, username):
    conn = _connect()
    c = conn.cursor()
    c.execute('DELETE FROM stories WHERE id=? AND username=?',
              (story_id, username))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


# ─── Avatar Gallery ───

def add_user_avatar(username, avatar_path, set_active=True):
    conn = _connect()
    c = conn.cursor()
    if set_active:
        c.execute(
            'UPDATE user_avatars SET is_active=0 WHERE username=?', (username,))
    c.execute('INSERT INTO user_avatars (username, avatar_path, is_active) VALUES (?,?,?)',
              (username, avatar_path, 1 if set_active else 0))
    if set_active:
        c.execute('UPDATE user_profiles SET avatar_path=? WHERE username=?',
                  (avatar_path, username))
    conn.commit()
    conn.close()
    return True


def get_user_avatars(username):
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT id, avatar_path, is_active, created_at FROM user_avatars WHERE username=? ORDER BY created_at DESC',
              (username,))
    rows = c.fetchall()
    conn.close()
    return [{'id': r[0], 'avatar_path': r[1], 'is_active': r[2], 'created_at': r[3]} for r in rows]


def delete_user_avatar(avatar_id, username):
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT avatar_path, is_active FROM user_avatars WHERE id=? AND username=?',
              (avatar_id, username))
    row = c.fetchone()
    if not row:
        conn.close()
        return False
    was_active = row[1]
    c.execute('DELETE FROM user_avatars WHERE id=? AND username=?',
              (avatar_id, username))
    if was_active:
        c.execute(
            'SELECT avatar_path FROM user_avatars WHERE username=? ORDER BY created_at DESC LIMIT 1', (username,))
        next_avatar = c.fetchone()
        if next_avatar:
            c.execute('UPDATE user_avatars SET is_active=1 WHERE username=? AND avatar_path=?',
                      (username, next_avatar[0]))
            c.execute('UPDATE user_profiles SET avatar_path=? WHERE username=?',
                      (next_avatar[0], username))
        else:
            c.execute(
                'UPDATE user_profiles SET avatar_path=NULL WHERE username=?', (username,))
    conn.commit()
    conn.close()
    return True


def set_active_avatar(avatar_id, username):
    conn = _connect()
    c = conn.cursor()
    c.execute('UPDATE user_avatars SET is_active=0 WHERE username=?', (username,))
    c.execute('UPDATE user_avatars SET is_active=1 WHERE id=? AND username=?',
              (avatar_id, username))
    c.execute('SELECT avatar_path FROM user_avatars WHERE id=?', (avatar_id,))
    row = c.fetchone()
    if row:
        c.execute(
            'UPDATE user_profiles SET avatar_path=? WHERE username=?', (row[0], username))
    conn.commit()
    conn.close()
    return True


def change_username(old_username, new_username):
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT 1 FROM users WHERE username=?', (new_username,))
    if c.fetchone():
        conn.close()
        return False, 'Имя пользователя уже занято'
    try:
        c.execute('UPDATE users SET username=? WHERE username=?',
                  (new_username, old_username))
        c.execute('UPDATE user_profiles SET username=? WHERE username=?',
                  (new_username, old_username))
        c.execute('UPDATE messages SET sender=? WHERE sender=?',
                  (new_username, old_username))
        c.execute('UPDATE messages SET recipient=? WHERE recipient=?',
                  (new_username, old_username))
        c.execute('UPDATE group_members SET username=? WHERE username=?',
                  (new_username, old_username))
        c.execute('UPDATE groups SET creator=? WHERE creator=?',
                  (new_username, old_username))
        c.execute('UPDATE contacts SET owner=? WHERE owner=?',
                  (new_username, old_username))
        c.execute('UPDATE contacts SET contact_username=? WHERE contact_username=?',
                  (new_username, old_username))
        c.execute('UPDATE stories SET username=? WHERE username=?',
                  (new_username, old_username))
        c.execute('UPDATE user_avatars SET username=? WHERE username=?',
                  (new_username, old_username))
        c.execute('UPDATE reports SET reporter=? WHERE reporter=?',
                  (new_username, old_username))
        c.execute('UPDATE reports SET reported_user=? WHERE reported_user=?',
                  (new_username, old_username))
        conn.commit()
        conn.close()
        return True, 'OK'
    except Exception as e:
        conn.close()
        return False, str(e)


# ─── User Blocks ───

def block_user_by_user(blocker, blocked):
    conn = _connect()
    c = conn.cursor()
    try:
        c.execute(
            'INSERT INTO user_blocks (blocker, blocked) VALUES (?, ?)', (blocker, blocked))
        conn.commit()
        return True
    except sqlite3.IntegrityError:
        return False
    finally:
        conn.close()


def unblock_user_by_user(blocker, blocked):
    conn = _connect()
    c = conn.cursor()
    c.execute('DELETE FROM user_blocks WHERE blocker=? AND blocked=?',
              (blocker, blocked))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


def get_blocked_by_user(blocker):
    conn = _connect()
    c = conn.cursor()
    c.execute('''SELECT b.blocked, b.created_at, p.full_name, p.avatar_path
        FROM user_blocks b
        LEFT JOIN user_profiles p ON b.blocked = p.username
        WHERE b.blocker=? ORDER BY b.created_at DESC''', (blocker,))
    rows = c.fetchall()
    conn.close()
    return [{'username': r[0], 'blocked_at': r[1], 'full_name': r[2], 'avatar_path': r[3]} for r in rows]


def is_blocked_by_user(blocker, blocked):
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT 1 FROM user_blocks WHERE blocker=? AND blocked=?',
              (blocker, blocked))
    result = c.fetchone()
    conn.close()
    return result is not None


# ─── Contacts ───

def add_contact(owner, contact_username, nickname=None):
    conn = _connect()
    c = conn.cursor()
    try:
        c.execute('INSERT INTO contacts (owner, contact_username, nickname) VALUES (?, ?, ?)',
                  (owner, contact_username, nickname))
        conn.commit()
        return True
    except sqlite3.IntegrityError:
        return False
    finally:
        conn.close()


def remove_contact(owner, contact_username):
    conn = _connect()
    c = conn.cursor()
    c.execute('DELETE FROM contacts WHERE owner=? AND contact_username=?',
              (owner, contact_username))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


def get_contacts(owner):
    conn = _connect()
    c = conn.cursor()
    c.execute('''SELECT c.contact_username, c.nickname, c.created_at,
        p.full_name, p.avatar_path, u.phone
        FROM contacts c
        JOIN users u ON c.contact_username = u.username
        LEFT JOIN user_profiles p ON c.contact_username = p.username
        WHERE c.owner=? ORDER BY p.full_name, c.contact_username''', (owner,))
    rows = c.fetchall()
    conn.close()
    return [{'username': r[0], 'nickname': r[1], 'added_at': r[2],
             'full_name': r[3], 'avatar_path': r[4], 'phone': r[5]} for r in rows]


def is_contact(owner, contact_username):
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT 1 FROM contacts WHERE owner=? AND contact_username=?',
              (owner, contact_username))
    result = c.fetchone()
    conn.close()
    return result is not None


# ─── Original chat functions (unchanged) ───

def create_group(group_name, members, creator):
    conn = _connect()
    c = conn.cursor()
    c.execute('INSERT INTO groups (group_name, creator) VALUES (?, ?)',
              (group_name, creator))
    group_id = c.lastrowid
    for member in members:
        is_admin = 1 if member == creator else 0
        c.execute('INSERT INTO group_members (group_id, username, is_admin) VALUES (?, ?, ?)',
                  (group_id, member, is_admin))
    conn.commit()
    conn.close()
    return group_id


def add_group_member(group_id, username):
    conn = _connect()
    c = conn.cursor()
    try:
        c.execute('INSERT INTO group_members (group_id, username, is_admin) VALUES (?, ?, 0)',
                  (group_id, username))
        conn.commit()
        return True
    except sqlite3.IntegrityError:
        return False
    finally:
        conn.close()


def remove_group_member(group_id, username):
    conn = _connect()
    c = conn.cursor()
    c.execute('DELETE FROM group_members WHERE group_id=? AND username=?',
              (group_id, username))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


def get_group_members(group_id):
    conn = _connect()
    c = conn.cursor()
    c.execute(
        'SELECT username, is_admin, permissions, nickname FROM group_members WHERE group_id=?', (group_id,))
    members = [{'username': row[0], 'is_admin': row[1],
                'permissions': row[2] or '', 'nickname': row[3] or ''}
               for row in c.fetchall()]
    c.execute(
        'SELECT creator, admin_only_messages, group_name FROM groups WHERE group_id=?', (group_id,))
    group_info = c.fetchone()
    conn.close()
    return {'members': members, 'creator': group_info[0],
            'admin_only_messages': group_info[1], 'group_name': group_info[2]}


def appoint_admin(group_id, username, permissions=None):
    """Назначает администратора с гранулярными правами."""
    conn = _connect()
    c = conn.cursor()
    perm_str = ','.join(
        permissions) if permissions else 'change_info,post_messages,edit_messages,delete_messages,post_stories,edit_stories,delete_stories,add_members,manage_broadcast,manage_messages,ban_users'
    c.execute('UPDATE group_members SET is_admin=1, permissions=? WHERE group_id=? AND username=?',
              (perm_str, group_id, username))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


def update_admin_permissions(group_id, username, permissions):
    """Обновляет права администратора."""
    conn = _connect()
    c = conn.cursor()
    perm_str = ','.join(permissions) if permissions else ''
    c.execute('UPDATE group_members SET permissions=? WHERE group_id=? AND username=?',
              (perm_str, group_id, username))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


def revoke_admin(group_id, username):
    conn = _connect()
    c = conn.cursor()
    c.execute('UPDATE group_members SET is_admin=0, permissions=? WHERE group_id=? AND username=?',
              ('', group_id, username))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


def set_member_nickname(group_id, username, nickname):
    """Устанавливает тег (nickname) участника в группе."""
    conn = _connect()
    c = conn.cursor()
    c.execute('UPDATE group_members SET nickname=? WHERE group_id=? AND username=?',
              (nickname or '', group_id, username))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


# ─── Group info (description, avatar, invite) ───

def update_group_info(group_id, group_name=None, description=None, avatar_path=None):
    """Обновляет информацию о группе."""
    conn = _connect()
    c = conn.cursor()
    if group_name is not None:
        c.execute('UPDATE groups SET group_name=? WHERE group_id=?',
                  (group_name, group_id))
    if description is not None:
        c.execute('UPDATE groups SET description=? WHERE group_id=?',
                  (description, group_id))
    if avatar_path is not None:
        c.execute('UPDATE groups SET avatar_path=? WHERE group_id=?',
                  (avatar_path, group_id))
    conn.commit()
    conn.close()
    return True


def get_group_info(group_id):
    """Возвращает полную информацию о группе."""
    conn = _connect()
    c = conn.cursor()
    c.execute('''SELECT group_id, group_name, creator, admin_only_messages,
        description, avatar_path, invite_code FROM groups WHERE group_id=?''', (group_id,))
    r = c.fetchone()
    if not r:
        conn.close()
        return None
    c.execute('SELECT COUNT(*) FROM group_members WHERE group_id=?', (group_id,))
    member_count = c.fetchone()[0]
    conn.close()
    return {
        'group_id': r[0], 'group_name': r[1], 'creator': r[2],
        'admin_only_messages': r[3], 'description': r[4] or '',
        'avatar_path': r[5], 'invite_code': r[6], 'member_count': member_count
    }


def generate_invite_code(group_id):
    """Генерирует или возвращает существующий invite-код."""
    import uuid
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT invite_code FROM groups WHERE group_id=?', (group_id,))
    row = c.fetchone()
    if row and row[0]:
        conn.close()
        return row[0]
    code = uuid.uuid4().hex[:12]
    c.execute('UPDATE groups SET invite_code=? WHERE group_id=?',
              (code, group_id))
    conn.commit()
    conn.close()
    return code


def revoke_invite_code(group_id):
    """Отзывает invite-код и генерирует новый."""
    import uuid
    conn = _connect()
    c = conn.cursor()
    code = uuid.uuid4().hex[:12]
    c.execute('UPDATE groups SET invite_code=? WHERE group_id=?',
              (code, group_id))
    conn.commit()
    conn.close()
    return code


def join_by_invite(invite_code, username):
    """Присоединяется к группе по invite-коду."""
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT group_id FROM groups WHERE invite_code=?', (invite_code,))
    row = c.fetchone()
    if not row:
        conn.close()
        return None, 'Ссылка недействительна'
    group_id = row[0]
    try:
        c.execute('INSERT INTO group_members (group_id, username, is_admin) VALUES (?, ?, 0)',
                  (group_id, username))
        conn.commit()
        conn.close()
        return group_id, 'OK'
    except Exception:
        conn.close()
        return group_id, 'Вы уже в группе'


def search_global(query, current_user, limit=20):
    """Поиск по пользователям и группам."""
    conn = _connect()
    c = conn.cursor()
    q = f'%{query}%'
    # Users
    c.execute('''SELECT u.username, p.full_name, p.avatar_path FROM users u
        LEFT JOIN user_profiles p ON u.username = p.username
        WHERE (u.username LIKE ? OR p.full_name LIKE ?) AND u.username != ? AND u.is_banned=0
        LIMIT ?''', (q, q, current_user, limit))
    users = [{'type': 'user', 'username': r[0], 'full_name': r[1],
              'avatar_path': r[2]} for r in c.fetchall()]
    # Groups (public — all groups for now)
    c.execute('''SELECT group_id, group_name, avatar_path, description,
        (SELECT COUNT(*) FROM group_members WHERE group_id=g.group_id) as cnt
        FROM groups g WHERE group_name LIKE ? LIMIT ?''', (q, limit))
    groups = [{'type': 'group', 'group_id': r[0], 'group_name': r[1], 'avatar_path': r[2],
               'description': r[3], 'member_count': r[4]} for r in c.fetchall()]
    conn.close()
    return users + groups


def set_admin_only_messages(group_id, enabled):
    conn = _connect()
    c = conn.cursor()
    c.execute('UPDATE groups SET admin_only_messages=? WHERE group_id=?',
              (1 if enabled else 0, group_id))
    conn.commit()
    conn.close()


def is_user_admin_or_creator(group_id, username):
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT is_admin FROM group_members WHERE group_id=? AND username=?',
              (group_id, username))
    member = c.fetchone()
    c.execute('SELECT creator FROM groups WHERE group_id=?', (group_id,))
    creator = c.fetchone()
    conn.close()
    return (member and member[0] == 1) or (creator and creator[0] == username)


def save_message(sender, recipient=None, group_id=None, message=None, file=None,
                 forwarded_from=None, reply_to_id=None, sticker=False):
    conn = _connect()
    conn.execute('PRAGMA journal_mode=WAL;')
    try:
        with conn:
            c = conn.cursor()
            if group_id:
                c.execute(
                    'SELECT admin_only_messages FROM groups WHERE group_id=?', (group_id,))
                admin_only = c.fetchone()
                if admin_only and admin_only[0] and not is_user_admin_or_creator(group_id, sender):
                    return False
            timestamp = datetime.utcnow().isoformat()
            # Encrypt message content at rest
            encrypted_msg = encrypt_message(
                message, get_server_key()) if message else message
            c.execute('''INSERT INTO messages (sender, recipient, group_id, message, timestamp,
                file, forwarded_from, reply_to_id, sticker, is_read)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
                      (sender, recipient, group_id, encrypted_msg, timestamp, file,
                       forwarded_from, reply_to_id, sticker, 0))
            return c.lastrowid
    except sqlite3.Error as e:
        logging.error(f"Database error while saving message: {e}")
        raise
    finally:
        conn.close()


def get_messages(sender, recipient=None, group_id=None, limit=50, offset=0):
    conn = _connect()
    conn.execute('PRAGMA journal_mode=WAL;')
    try:
        with conn:
            c = conn.cursor()
            if group_id:
                c.execute('''SELECT id, sender, recipient, group_id, message, timestamp,
                    is_read, file, forwarded_from, reply_to_id, sticker, edited_at
                    FROM messages WHERE group_id=? AND is_deleted=0
                    ORDER BY timestamp ASC LIMIT ? OFFSET ?''', (group_id, limit, offset))
            else:
                c.execute('''SELECT id, sender, recipient, group_id, message, timestamp,
                    is_read, file, forwarded_from, reply_to_id, sticker, edited_at
                    FROM messages WHERE ((sender=? AND recipient=?) OR (sender=? AND recipient=?))
                    AND group_id IS NULL AND is_deleted=0
                    ORDER BY timestamp ASC LIMIT ? OFFSET ?''',
                          (sender, recipient, recipient, sender, limit, offset))
            key = get_server_key()
            results = []
            for r in c.fetchall():
                msg_text = r[4]
                if msg_text and not r[10]:
                    try:
                        msg_text = decrypt_message(msg_text, key)
                    except Exception:
                        pass
                results.append({'id': r[0], 'sender': r[1], 'recipient': r[2], 'group_id': r[3],
                                'message': msg_text, 'timestamp': r[5], 'is_read': r[6], 'file': r[7],
                                'forwarded_from': r[8], 'reply_to_id': r[9], 'sticker': r[10],
                                'edited_at': r[11]})
            return results
    except sqlite3.Error as e:
        logging.error(f"Database error in get_messages: {e}")
        raise
    finally:
        conn.close()


def get_chats(username):
    conn = _connect()
    c = conn.cursor()
    key = get_server_key()

    # Load contact nicknames for this user
    c.execute('SELECT contact_username, nickname FROM contacts WHERE owner=? AND nickname IS NOT NULL AND nickname != ""',
              (username,))
    contact_nicks = {r[0]: r[1] for r in c.fetchall()}

    c.execute('''SELECT DISTINCT CASE WHEN sender=? THEN recipient ELSE sender END AS username
        FROM messages WHERE (sender=? OR recipient=?) AND group_id IS NULL AND is_deleted=0''',
              (username, username, username))
    direct_chats = [{'username': row[0], 'is_group': False}
                    for row in c.fetchall()]
    c.execute('''SELECT g.group_id, g.group_name, g.avatar_path FROM groups g
        JOIN group_members gm ON g.group_id=gm.group_id WHERE gm.username=?''', (username,))
    group_chats = [{'group_id': row[0], 'group_name': row[1], 'avatar_path': row[2],
                    'is_group': True} for row in c.fetchall()]
    result = []
    for chat in direct_chats:
        c.execute('''SELECT COUNT(*) FROM messages
            WHERE sender=? AND recipient=? AND is_read=0 AND is_deleted=0 AND group_id IS NULL''',
                  (chat['username'], username))
        unread = c.fetchone()[0]
        # Last message
        c.execute('''SELECT message, sender, timestamp, file, sticker FROM messages
            WHERE ((sender=? AND recipient=?) OR (sender=? AND recipient=?))
            AND group_id IS NULL AND is_deleted=0
            ORDER BY timestamp DESC LIMIT 1''',
                  (username, chat['username'], chat['username'], username))
        last = c.fetchone()
        last_msg = ''
        last_time = ''
        last_sender = ''
        if last:
            msg_text = last[0]
            if msg_text and not last[4]:
                try:
                    msg_text = decrypt_message(msg_text, key)
                except Exception:
                    pass
            last_sender = last[1]
            last_time = last[2] or ''
            if last[4]:
                last_msg = 'Стикер'
            elif last[3]:
                last_msg = msg_text or 'Файл'
            else:
                last_msg = msg_text or ''
        result.append({'username': chat['username'], 'unread_count': unread,
                       'is_group': False, 'last_message': last_msg,
                       'last_time': last_time, 'last_sender': last_sender,
                       'contact_name': contact_nicks.get(chat['username'])})
    for chat in group_chats:
        c.execute('''SELECT COUNT(*) FROM messages m JOIN group_members gm ON m.group_id=gm.group_id
            WHERE m.group_id=? AND gm.username=? AND m.is_read=0 AND m.is_deleted=0''',
                  (chat['group_id'], username))
        unread = c.fetchone()[0]
        c.execute('''SELECT message, sender, timestamp, file, sticker FROM messages
            WHERE group_id=? AND is_deleted=0
            ORDER BY timestamp DESC LIMIT 1''', (chat['group_id'],))
        last = c.fetchone()
        last_msg = ''
        last_time = ''
        last_sender = ''
        if last:
            msg_text = last[0]
            if msg_text and not last[4]:
                try:
                    msg_text = decrypt_message(msg_text, key)
                except Exception:
                    pass
            last_sender = last[1]
            last_time = last[2] or ''
            if last[4]:
                last_msg = 'Стикер'
            elif last[3]:
                last_msg = msg_text or 'Файл'
            else:
                last_msg = msg_text or ''
        result.append({'group_id': chat['group_id'], 'group_name': chat['group_name'],
                       'avatar_path': chat.get('avatar_path'),
                       'unread_count': unread, 'is_group': True,
                       'last_message': last_msg, 'last_time': last_time,
                       'last_sender': last_sender})
    conn.close()
    # Sort by last_time descending (most recent first)
    return sorted(result, key=lambda x: x.get('last_time') or '', reverse=True)


def mark_messages_as_read(sender, recipient=None, group_id=None):
    conn = _connect()
    c = conn.cursor()
    if group_id:
        c.execute(
            'UPDATE messages SET is_read=1 WHERE group_id=? AND is_deleted=0', (group_id,))
    else:
        c.execute('''UPDATE messages SET is_read=1
            WHERE sender=? AND recipient=? AND group_id IS NULL AND is_deleted=0''', (sender, recipient))
    conn.commit()
    conn.close()


def delete_message(message_id):
    conn = _connect()
    c = conn.cursor()
    c.execute('UPDATE messages SET is_deleted=1 WHERE id=?', (message_id,))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


def edit_message(message_id, sender, new_text):
    """Редактирует текст сообщения. Только автор может редактировать."""
    conn = _connect()
    c = conn.cursor()
    c.execute(
        'SELECT sender FROM messages WHERE id=? AND is_deleted=0', (message_id,))
    row = c.fetchone()
    if not row or row[0] != sender:
        conn.close()
        return False
    encrypted = encrypt_message(
        new_text, get_server_key()) if new_text else new_text
    c.execute('UPDATE messages SET message=?, edited_at=? WHERE id=?',
              (encrypted, datetime.utcnow().isoformat(), message_id))
    conn.commit()
    conn.close()
    return True


def search_messages_in_chat(username, query, recipient=None, group_id=None, limit=50):
    """Поиск сообщений в конкретном чате."""
    conn = _connect()
    c = conn.cursor()
    key = get_server_key()
    if group_id:
        c.execute('''SELECT id, sender, message, timestamp, file, sticker
            FROM messages WHERE group_id=? AND is_deleted=0
            ORDER BY timestamp DESC LIMIT 200''', (group_id,))
    else:
        c.execute('''SELECT id, sender, message, timestamp, file, sticker
            FROM messages WHERE ((sender=? AND recipient=?) OR (sender=? AND recipient=?))
            AND group_id IS NULL AND is_deleted=0
            ORDER BY timestamp DESC LIMIT 200''',
                  (username, recipient, recipient, username))
    results = []
    q = query.lower()
    for r in c.fetchall():
        msg_text = r[2]
        if msg_text and not r[5]:
            try:
                msg_text = decrypt_message(msg_text, key)
            except Exception:
                pass
        if msg_text and q in msg_text.lower():
            results.append({
                'id': r[0], 'sender': r[1], 'message': msg_text,
                'timestamp': r[3], 'file': r[4], 'sticker': r[5]
            })
            if len(results) >= limit:
                break
    conn.close()
    return results


# ─── Call history ───

def call_start(caller, callee, call_type='audio'):
    """Создаёт запись о начатом звонке, возвращает call_id."""
    conn = _connect()
    c = conn.cursor()
    c.execute(
        'INSERT INTO call_history (caller, callee, call_type, status, started_at) VALUES (?, ?, ?, ?, ?)',
        (caller, callee, call_type, 'calling', datetime.utcnow().isoformat())
    )
    call_id = c.lastrowid
    conn.commit()
    conn.close()
    return call_id


def call_answered(call_id):
    """Отмечает звонок как принятый."""
    conn = _connect()
    c = conn.cursor()
    c.execute(
        'UPDATE call_history SET status=?, answered_at=? WHERE id=?',
        ('active', datetime.utcnow().isoformat(), call_id)
    )
    conn.commit()
    conn.close()


def call_finish(call_id, status):
    """Завершает звонок: status = 'completed' | 'missed' | 'rejected'."""
    conn = _connect()
    c = conn.cursor()
    now = datetime.utcnow()
    c.execute(
        'SELECT answered_at, started_at FROM call_history WHERE id=?', (call_id,))
    row = c.fetchone()
    duration = 0
    if row and status == 'completed':
        ref_str = row[0] or row[1]
        try:
            ref = datetime.fromisoformat(ref_str)
            duration = max(0, int((now - ref).total_seconds()))
        except Exception:
            pass
    c.execute(
        'UPDATE call_history SET status=?, ended_at=?, duration_sec=? WHERE id=?',
        (status, now.isoformat(), duration, call_id)
    )
    conn.commit()
    conn.close()
    return duration


def get_call_history_for_pair(user1, user2, limit=50):
    """Возвращает историю звонков между двумя пользователями."""
    conn = _connect()
    c = conn.cursor()
    c.execute('''
        SELECT id, caller, callee, call_type, status, started_at, duration_sec
        FROM call_history
        WHERE (caller=? AND callee=?) OR (caller=? AND callee=?)
        ORDER BY started_at DESC LIMIT ?
    ''', (user1, user2, user2, user1, limit))
    rows = c.fetchall()
    conn.close()
    return [
        {
            'id': r[0], 'caller': r[1], 'callee': r[2],
            'call_type': r[3], 'status': r[4],
            'started_at': r[5], 'duration_sec': r[6] or 0
        }
        for r in rows
    ]


def get_all_call_history(limit=200):
    """Для админ-панели — все звонки."""
    conn = _connect()
    c = conn.cursor()
    c.execute('''
        SELECT id, caller, callee, call_type, status, started_at, duration_sec
        FROM call_history
        ORDER BY started_at DESC LIMIT ?
    ''', (limit,))
    rows = c.fetchall()
    conn.close()
    return [
        {
            'id': r[0], 'caller': r[1], 'callee': r[2],
            'call_type': r[3], 'status': r[4],
            'started_at': r[5], 'duration_sec': r[6] or 0
        }
        for r in rows
    ]


# ─── Reactions ───

def toggle_reaction(message_id, username, emoji):
    """Добавляет или убирает реакцию. Возвращает 'added' или 'removed'."""
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT id FROM message_reactions WHERE message_id=? AND username=? AND emoji=?',
              (message_id, username, emoji))
    existing = c.fetchone()
    if existing:
        c.execute('DELETE FROM message_reactions WHERE id=?', (existing[0],))
        conn.commit()
        conn.close()
        return 'removed'
    else:
        c.execute('INSERT INTO message_reactions (message_id, username, emoji) VALUES (?, ?, ?)',
                  (message_id, username, emoji))
        conn.commit()
        conn.close()
        return 'added'


def get_reactions(message_id):
    """Возвращает реакции для сообщения: [{emoji, count, users}]."""
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT emoji, GROUP_CONCAT(username) FROM message_reactions WHERE message_id=? GROUP BY emoji',
              (message_id,))
    rows = c.fetchall()
    conn.close()
    return [{'emoji': r[0], 'count': len(r[1].split(',')), 'users': r[1].split(',')} for r in rows]


def get_reactions_bulk(message_ids):
    """Возвращает реакции для списка сообщений."""
    if not message_ids:
        return {}
    conn = _connect()
    c = conn.cursor()
    placeholders = ','.join('?' * len(message_ids))
    c.execute(f'SELECT message_id, emoji, GROUP_CONCAT(username) FROM message_reactions WHERE message_id IN ({placeholders}) GROUP BY message_id, emoji',
              message_ids)
    rows = c.fetchall()
    conn.close()
    result = {}
    for r in rows:
        mid = r[0]
        if mid not in result:
            result[mid] = []
        result[mid].append({'emoji': r[1], 'count': len(
            r[2].split(',')), 'users': r[2].split(',')})
    return result


# ─── Polls / Votes / Quizzes ───

def create_poll(group_id, creator, question, options, poll_type='poll',
                is_anonymous=False, allows_multiple=False, correct_option=None):
    """Создаёт опрос/голосование/викторину. Возвращает poll_id."""
    conn = _connect()
    c = conn.cursor()
    c.execute('''INSERT INTO polls (group_id, creator, question, poll_type, is_anonymous, allows_multiple, correct_option)
        VALUES (?, ?, ?, ?, ?, ?, ?)''',
              (group_id, creator, question, poll_type, int(is_anonymous), int(allows_multiple), correct_option))
    poll_id = c.lastrowid
    for i, opt in enumerate(options):
        c.execute('INSERT INTO poll_options (poll_id, option_text, option_index) VALUES (?, ?, ?)',
                  (poll_id, opt, i))
    conn.commit()
    conn.close()
    return poll_id


def vote_poll(poll_id, option_id, username):
    """Голосует за вариант. Возвращает True если успешно."""
    conn = _connect()
    c = conn.cursor()
    # Проверяем allows_multiple
    c.execute('SELECT allows_multiple FROM polls WHERE id=?', (poll_id,))
    poll = c.fetchone()
    if not poll:
        conn.close()
        return False
    if not poll[0]:
        # Удаляем предыдущий голос если не множественный выбор
        c.execute(
            'DELETE FROM poll_votes WHERE poll_id=? AND username=?', (poll_id, username))
    try:
        c.execute('INSERT INTO poll_votes (poll_id, option_id, username) VALUES (?, ?, ?)',
                  (poll_id, option_id, username))
        conn.commit()
        conn.close()
        return True
    except sqlite3.IntegrityError:
        conn.close()
        return False


def retract_vote(poll_id, option_id, username):
    """Отменяет голос."""
    conn = _connect()
    c = conn.cursor()
    c.execute('DELETE FROM poll_votes WHERE poll_id=? AND option_id=? AND username=?',
              (poll_id, option_id, username))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


def get_poll(poll_id):
    """Возвращает полные данные опроса с результатами."""
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT id, group_id, creator, question, poll_type, is_anonymous, allows_multiple, correct_option, created_at FROM polls WHERE id=?',
              (poll_id,))
    p = c.fetchone()
    if not p:
        conn.close()
        return None
    c.execute('SELECT id, option_text, option_index FROM poll_options WHERE poll_id=? ORDER BY option_index', (poll_id,))
    options = []
    for o in c.fetchall():
        c.execute(
            'SELECT username FROM poll_votes WHERE poll_id=? AND option_id=?', (poll_id, o[0]))
        voters = [r[0] for r in c.fetchall()]
        options.append({'id': o[0], 'text': o[1], 'index': o[2],
                       'votes': len(voters), 'voters': voters})
    c.execute(
        'SELECT COUNT(DISTINCT username) FROM poll_votes WHERE poll_id=?', (poll_id,))
    total_voters = c.fetchone()[0]
    conn.close()
    return {
        'id': p[0], 'group_id': p[1], 'creator': p[2], 'question': p[3],
        'poll_type': p[4], 'is_anonymous': bool(p[5]), 'allows_multiple': bool(p[6]),
        'correct_option': p[7], 'created_at': p[8], 'options': options,
        'total_voters': total_voters
    }


# ─── Pinned messages ───

def pin_message(chat_type, chat_id, message_id, pinned_by):
    """Закрепляет сообщение. chat_type='group'|'direct', chat_id=group_id или 'user1:user2' (sorted)."""
    conn = _connect()
    c = conn.cursor()
    # Remove existing pin for this chat
    c.execute('DELETE FROM pinned_messages WHERE chat_type=? AND chat_id=?',
              (chat_type, str(chat_id)))
    c.execute('INSERT INTO pinned_messages (chat_type, chat_id, message_id, pinned_by) VALUES (?, ?, ?, ?)',
              (chat_type, str(chat_id), message_id, pinned_by))
    conn.commit()
    conn.close()
    return True


def unpin_message(chat_type, chat_id):
    """Открепляет сообщение."""
    conn = _connect()
    c = conn.cursor()
    c.execute('DELETE FROM pinned_messages WHERE chat_type=? AND chat_id=?',
              (chat_type, str(chat_id)))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


def get_pinned_message(chat_type, chat_id):
    """Возвращает закреплённое сообщение для чата."""
    conn = _connect()
    c = conn.cursor()
    c.execute('''SELECT p.message_id, m.sender, m.message, m.file, m.sticker, p.pinned_by
        FROM pinned_messages p JOIN messages m ON p.message_id = m.id
        WHERE p.chat_type=? AND p.chat_id=? AND m.is_deleted=0
        ORDER BY p.pinned_at DESC LIMIT 1''', (chat_type, str(chat_id)))
    row = c.fetchone()
    conn.close()
    if not row:
        return None
    msg_text = row[2]
    if msg_text and not row[4]:
        try:
            key = get_server_key()
            msg_text = decrypt_message(msg_text, key)
        except Exception:
            pass
    return {
        'message_id': row[0], 'sender': row[1], 'message': msg_text,
        'file': row[3], 'sticker': row[4], 'pinned_by': row[5]
    }


def get_direct_chat_id(user1, user2):
    """Генерирует уникальный ID для личного чата."""
    return ':'.join(sorted([user1, user2]))


# ─── Scheduled messages ───

def create_scheduled_message(sender, recipient, group_id, message, file, scheduled_at):
    """Создаёт запланированное сообщение."""
    conn = _connect()
    c = conn.cursor()
    encrypted = encrypt_message(
        message, get_server_key()) if message else message
    c.execute('''INSERT INTO scheduled_messages (sender, recipient, group_id, message, file, scheduled_at)
        VALUES (?, ?, ?, ?, ?, ?)''', (sender, recipient, group_id, encrypted, file, scheduled_at))
    sid = c.lastrowid
    conn.commit()
    conn.close()
    return sid


def get_scheduled_messages(sender, recipient=None, group_id=None):
    """Возвращает запланированные сообщения для чата."""
    conn = _connect()
    c = conn.cursor()
    key = get_server_key()
    if group_id:
        c.execute('SELECT id, message, file, scheduled_at FROM scheduled_messages WHERE sender=? AND group_id=? AND sent=0 ORDER BY scheduled_at', (sender, group_id))
    elif recipient:
        c.execute('SELECT id, message, file, scheduled_at FROM scheduled_messages WHERE sender=? AND recipient=? AND sent=0 ORDER BY scheduled_at', (sender, recipient))
    else:
        c.execute('SELECT id, message, file, scheduled_at FROM scheduled_messages WHERE sender=? AND sent=0 ORDER BY scheduled_at', (sender,))
    results = []
    for r in c.fetchall():
        msg = r[1]
        if msg:
            try:
                msg = decrypt_message(msg, key)
            except:
                pass
        results.append({'id': r[0], 'message': msg,
                       'file': r[2], 'scheduled_at': r[3]})
    conn.close()
    return results


def get_due_scheduled_messages():
    """Возвращает сообщения, которые пора отправить."""
    conn = _connect()
    c = conn.cursor()
    now = datetime.utcnow().isoformat()
    c.execute('SELECT id, sender, recipient, group_id, message, file FROM scheduled_messages WHERE sent=0 AND scheduled_at <= ?', (now,))
    key = get_server_key()
    results = []
    for r in c.fetchall():
        msg = r[4]
        if msg:
            try:
                msg = decrypt_message(msg, key)
            except:
                pass
        results.append({'id': r[0], 'sender': r[1], 'recipient': r[2],
                       'group_id': r[3], 'message': msg, 'file': r[5]})
    conn.close()
    return results


def mark_scheduled_sent(sid):
    conn = _connect()
    c = conn.cursor()
    c.execute('UPDATE scheduled_messages SET sent=1 WHERE id=?', (sid,))
    conn.commit()
    conn.close()


def delete_scheduled_message(sid, sender):
    conn = _connect()
    c = conn.cursor()
    c.execute(
        'DELETE FROM scheduled_messages WHERE id=? AND sender=?', (sid, sender))
    affected = c.rowcount
    conn.commit()
    conn.close()
    return affected > 0


# ─── App Settings (key-value store) ───

def get_setting(key, default=None):
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT value FROM app_settings WHERE key=?', (key,))
    row = c.fetchone()
    conn.close()
    return row[0] if row else default


def set_setting(key, value):
    conn = _connect()
    c = conn.cursor()
    c.execute(
        'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', (key, str(value)))
    conn.commit()
    conn.close()


def get_all_settings():
    conn = _connect()
    c = conn.cursor()
    c.execute('SELECT key, value FROM app_settings')
    rows = c.fetchall()
    conn.close()
    return {r[0]: r[1] for r in rows}
