# Запуск Chat на Synology NAS (DSM 7.2+ Container Manager)

## 1. Подготовка папок
В **File Station** создайте:
```text
/volume1/docker/chat/
/volume1/docker/chat/data/
```
При старте контейнер сам создаст структуру внутри `data/` и настроит права под `PUID:PGID`:
```text
data/
  db/chat.sqlite               # База SQLite (WAL)
  uploads/
    images/YYYY/MM/            # Изображения
    voice/YYYY/MM/             # Голосовые сообщения
    video/YYYY/MM/             # Видеосообщения (кружки)
    files/YYYY/MM/             # Документы и файлы
    avatars/<userId>/          # Аватары пользователей и групп
  cache/
    thumbnails/                # Кеш миниатюр
    temp/                      # Временный буфер загрузок
    downloads/                 # Кеш выдачи
```

## 2. Настройка `.env`
1. Скопируйте файлы проекта в `/volume1/docker/chat/`.
2. Переименуйте `.env.synology.example` в `.env` и заполните:
   - `PUID` / `PGID` — можно узнать в SSH командой `id` (часто `1026` и `100`).
   - `SESSION_SECRET` — сгенерируйте ключ (`openssl rand -hex 32`), чтобы **2FA** и подписанные ссылки не сбрасывались при перезапуске контейнера.
   - `RP_ID` и `PUBLIC_ORIGIN` — ваш HTTPS-домен (нужно для **входа по отпечатку / Face ID / Windows Hello**).

## 3. Запуск в Container Manager
1. Откройте **Container Manager → Проект → Создать**.
2. Имя: `chat`, путь: `/volume1/docker/chat/`.
3. Выберите файл `docker-compose.synology.yml`.
4. Нажмите **Собрать и запустить**.
5. Откройте `http://<IP_SYNOLOGY>:3032` (или ваш HTTPS-домен) и создайте администратора.

## 4. HTTPS + WebSocket (обязательно для отпечатка, микрофона, камеры и PWA)
В DSM: **Панель управления → Портал для входа → Дополнительно → Обратный прокси → Создать**:
- Источник: `HTTPS`, ваш домен (`chat.example.com`), порт `443`
- Назначение: `HTTP`, `localhost`, порт `3032`
- Вкладка **Пользовательский заголовок → Создать → WebSocket**

> Примечание: **2FA (TOTP + резервные коды)** работает везде, включая локальный HTTP. **Вход по отпечатку (Passkey)** работает по HTTPS (или `localhost`).

## 5. Резервное копирование
Настройте **Hyper Backup** на папку `/volume1/docker/chat/data`.
