"""Конфигурация мессенджера"""
import os

BASE_DIR = os.path.abspath(os.path.dirname(__file__))

# Фиксированный ключ — сохраняется между перезапусками
# В продакшене задайте через переменную окружения SECRET_KEY
_KEY_FILE = os.path.join(BASE_DIR, '.flask_secret')
if os.environ.get('SECRET_KEY'):
    SECRET_KEY = os.environ['SECRET_KEY']
elif os.path.exists(_KEY_FILE):
    with open(_KEY_FILE, 'r') as f:
        SECRET_KEY = f.read().strip()
else:
    import secrets
    SECRET_KEY = secrets.token_hex(32)
    with open(_KEY_FILE, 'w') as f:
        f.write(SECRET_KEY)

HOST = os.environ.get('MESSENGER_HOST', '0.0.0.0')
PORT = int(os.environ.get('MESSENGER_PORT', 5000))
DEBUG = os.environ.get('MESSENGER_DEBUG', 'true').lower() == 'true'

DB_PATH = os.path.join(BASE_DIR, 'messenger.db')
UPLOAD_FOLDER = os.path.join(BASE_DIR, 'uploads')
AVATAR_FOLDER = os.path.join(BASE_DIR, 'uploads', 'avatars')
STICKER_FOLDER = os.path.join(BASE_DIR, 'stickers')

MAX_UPLOAD_SIZE = 50 * 1024 * 1024
ALLOWED_EXTENSIONS = {'png', 'jpg', 'jpeg', 'gif', 'webp',
                      'mp4', 'webm', 'mov', 'pdf', 'doc', 'docx', 'zip', 'rar'}
