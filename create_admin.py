"""Создание первого администратора.
Запуск: python create_admin.py
"""
from database import init_db, register_user, set_admin

init_db()

print('=== Создание администратора ===')
username = input('Имя пользователя: ').strip()
phone = input('Телефон (+7XXXXXXXXXX): ').strip()
password = input('Пароль (мин. 6 символов): ').strip()

success, msg = register_user(username, phone, password)
if success:
    set_admin(username)
    print(f'Администратор {username} создан. Пароль захеширован bcrypt.')
else:
    print(f'Регистрация: {msg}')
    set_admin(username)
    print(f'Права администратора назначены для {username}.')
