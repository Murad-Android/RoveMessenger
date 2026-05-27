"""
Криптографический модуль мессенджера.
- Хеширование паролей (bcrypt)
- Шифрование сообщений (AES-256-GCM)
- Обмен ключами (X25519 ECDH)
- Шифрование файлов
"""
import os
import base64
import hashlib
import bcrypt
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes


# ─── Password hashing (bcrypt) ───

def hash_password(password: str) -> str:
    """Хеширует пароль с bcrypt (cost factor 12)."""
    return bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt(rounds=12)).decode('utf-8')


def verify_password(password: str, hashed: str) -> bool:
    """Проверяет пароль против bcrypt хеша."""
    try:
        return bcrypt.checkpw(password.encode('utf-8'), hashed.encode('utf-8'))
    except Exception:
        return False


def is_bcrypt_hash(value: str) -> bool:
    """Проверяет, является ли строка bcrypt хешем."""
    return value.startswith('$2b$') or value.startswith('$2a$')


# ─── AES-256-GCM message encryption ───

def generate_message_key() -> bytes:
    """Генерирует случайный 256-bit ключ для AES-GCM."""
    return AESGCM.generate_key(bit_length=256)


def encrypt_message(plaintext: str, key: bytes) -> str:
    """
    Шифрует сообщение AES-256-GCM.
    Возвращает base64(nonce + ciphertext + tag).
    """
    if not plaintext:
        return plaintext
    aesgcm = AESGCM(key)
    nonce = os.urandom(12)  # 96-bit nonce для GCM
    ciphertext = aesgcm.encrypt(nonce, plaintext.encode('utf-8'), None)
    # nonce (12) + ciphertext+tag
    return base64.b64encode(nonce + ciphertext).decode('utf-8')


def decrypt_message(encrypted: str, key: bytes) -> str:
    """Расшифровывает сообщение AES-256-GCM. Бросает исключение если расшифровка не удалась."""
    if not encrypted:
        return encrypted
    data = base64.b64decode(encrypted)
    nonce = data[:12]
    ciphertext = data[12:]
    aesgcm = AESGCM(key)
    return aesgcm.decrypt(nonce, ciphertext, None).decode('utf-8')


# ─── X25519 Key Exchange (Diffie-Hellman) ───

def generate_keypair():
    """Генерирует пару ключей X25519. Возвращает (private_key_b64, public_key_b64)."""
    private_key = X25519PrivateKey.generate()
    public_key = private_key.public_key()
    priv_bytes = private_key.private_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PrivateFormat.Raw,
        encryption_algorithm=serialization.NoEncryption()
    )
    pub_bytes = public_key.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw
    )
    return base64.b64encode(priv_bytes).decode(), base64.b64encode(pub_bytes).decode()


def derive_shared_key(my_private_b64: str, their_public_b64: str) -> bytes:
    """
    Вычисляет общий ключ AES-256 из X25519 DH.
    my_private_b64: мой приватный ключ (base64)
    their_public_b64: публичный ключ собеседника (base64)
    """
    my_private = X25519PrivateKey.from_private_bytes(
        base64.b64decode(my_private_b64))
    their_public = X25519PublicKey.from_public_bytes(
        base64.b64decode(their_public_b64))
    shared_secret = my_private.exchange(their_public)
    # Derive AES-256 key using HKDF
    derived_key = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=None,
        info=b'katyusha-messenger-e2e',
    ).derive(shared_secret)
    return derived_key


# ─── File encryption ───

def encrypt_file(file_data: bytes, key: bytes) -> bytes:
    """Шифрует файл AES-256-GCM. Возвращает nonce(12) + ciphertext."""
    aesgcm = AESGCM(key)
    nonce = os.urandom(12)
    ciphertext = aesgcm.encrypt(nonce, file_data, None)
    return nonce + ciphertext


def decrypt_file(encrypted_data: bytes, key: bytes) -> bytes:
    """Расшифровывает файл. Бросает исключение если расшифровка не удалась."""
    nonce = encrypted_data[:12]
    ciphertext = encrypted_data[12:]
    aesgcm = AESGCM(key)
    return aesgcm.decrypt(nonce, ciphertext, None)


# ─── Server-side encryption key (for at-rest encryption) ───

_SERVER_KEY = None


def get_server_key() -> bytes:
    """
    Возвращает серверный ключ шифрования.
    Генерируется один раз и сохраняется в файл.
    Используется для шифрования сообщений at-rest в БД.
    """
    global _SERVER_KEY
    if _SERVER_KEY:
        return _SERVER_KEY
    key_file = os.path.join(os.path.dirname(__file__), '.server_key')
    if os.path.exists(key_file):
        with open(key_file, 'rb') as f:
            _SERVER_KEY = f.read()
    else:
        _SERVER_KEY = generate_message_key()
        with open(key_file, 'wb') as f:
            f.write(_SERVER_KEY)
        # Restrict permissions (best effort on Windows)
        try:
            os.chmod(key_file, 0o600)
        except Exception:
            pass
    return _SERVER_KEY
