<div align="center">
  <img src="./public/icon.svg" alt="Логотип Chat" width="84" height="84" />
  <h1>Chat</h1>
  <p>Лёгкий self-hosted мессенджер в стиле Telegram на SQLite — только чат и ничего лишнего.</p>
  <p>
    <a href="./README.md">English</a> · <strong>Русский</strong> · <a href="./README.es.md">Español</a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/React-19-3390ec?style=flat-square&logo=react&logoColor=white" alt="React 19" />
    <img src="https://img.shields.io/badge/Node.js-22-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 22" />
    <img src="https://img.shields.io/badge/SQLite-WAL-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite" />
    <img src="https://img.shields.io/badge/Docker-Synology_Ready-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
    <img src="https://img.shields.io/badge/2FA-TOTP_%26_Passkey-4fae4e?style=flat-square" alt="2FA & Passkey" />
  </p>
</div>

<p align="center">
  <img src="./docs/preview.png" alt="Скриншот Chat" width="100%" />
</p>

---

## Возможности

- **Интерфейс в стиле Telegram** — адаптивный под ПК, планшеты и смартфоны, с минималистичной векторной иконкой и полным набором логотипов для **PWA**, **Android** и **Windows**.
- **Простые роли и закрытый доступ** — только `admin` и `user`. Самостоятельная регистрация отключена: пользователей создаёт только администратор (первичная настройка админа выполняется один раз при пустой базе). Все участники видят друг друга.
- **Личные и групповые чаты** — создание групп, смена названия, описания и аватара, очистка всего чата, удаление отдельных сообщений, редактирование отправленных сообщений в течение **15 минут**, ответы, поиск, статусы прочтения и индикатор набора текста.
- **Голосовые и видеосообщения** — голосовые с визуальной волной и скоростью воспроизведения (`1x / 1.5x / 2x`), а также круглые видеокружки до 60 секунд.
- **Анимированные смайлы Колобанга + полный Emoji** — официальный HD-пак **Колобанга (101 анимированный GIF)** с автоматическим переключением **светлого** и **тёмного** скинов под тему, поиском по названию, крупными стикерами без фона при отправке 1–3 смайлов без текста, реакциями и полным каталогом Unicode Emoji из 6 категорий.
- **7 тем оформления** — `Light`, `Dark`, `Coffee`, `Dracula`, `Monokai`, `Nord`, `Midnight` с быстрым переключателем в шапке.
- **Шрифты, масштаб и языки** — выбор шрифта (`Manrope`, `Rubik`, `IBM Plex`, `System`, `Mono`), размера (`12–22px`) и масштаба (`85–120%`) с применением на **весь интерфейс** и живым превью, переключение **RU / EN / ES** (на экране входа — одна кнопка глобуса).
- **Скорость и офлайн-очередь** — база **SQLite (WAL)**, локальный кеш чатов и сообщений в IndexedDB и постоянная очередь отправки с автоповтором при восстановлении связи.
- **Безопасность** — скользящая сессия на **30 дней** (`HttpOnly`), двухфакторная аутентификация **2FA (TOTP + 8 одноразовых резервных кодов)** с шифрованием `AES-256-GCM` и вход по отпечатку / Face ID / Windows Hello (**Passkey / WebAuthn**).
- **Оповещения** — внутри приложения, браузерные/PWA, нативные уведомления в Windows-приложении (Electron) и Android APK (Capacitor).

---

## Структура хранения файлов

Все данные хранятся в одном томе `/data` в понятной иерархической структуре (не в плоской папке):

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
    temp/                      # Временный буфер загрузок (автоочистка)
    downloads/                 # Кеш потоковой выдачи
```

---

## Запуск на Synology NAS (DSM 7.2+ Container Manager)

Подробная инструкция: [`DEPLOY_SYNOLOGY.md`](./DEPLOY_SYNOLOGY.md).

1. Создайте в **File Station** папки `/volume1/docker/chat/` и `/volume1/docker/chat/data/`.
2. Скопируйте файлы проекта в `/volume1/docker/chat/`.
3. Переименуйте `.env.synology.example` в `.env` и укажите:
   - `PUID` / `PGID` — владелец папки (`id` в SSH, обычно `1026:100`).
   - `SESSION_SECRET` — постоянный случайный ключ (`openssl rand -hex 32`), чтобы **2FA** и подписанные ссылки сохранялись после перезапуска контейнера.
   - `RP_ID` и `PUBLIC_ORIGIN` — ваш HTTPS-домен (для входа по отпечатку / Passkey).
4. Откройте **Container Manager → Проект → Создать**, выберите путь `/volume1/docker/chat/` и файл `docker-compose.synology.yml`, нажмите **Собрать и запустить**.
5. Настройте **Обратный прокси (HTTPS + WebSocket)** в DSM (`Портал для входа → Дополнительно → Обратный прокси`), чтобы работали микрофон, камера, PWA и вход по отпечатку.

## Запуск через Docker Compose

```bash
cp .env.synology.example .env
docker compose up -d --build
```

Приложение доступно по адресу `http://localhost:3000`. Проверка состояния: `GET /api/health`.

---

## Переменные окружения

| Переменная | По умолчанию | Описание |
| --- | --- | --- |
| `PORT` | `3000` | Внутренний порт HTTP / WebSocket сервера |
| `HOST_PORT` | `3032` | Внешний порт на Synology (`docker-compose.synology.yml`) |
| `DATA_DIR` | `/data` (Docker) / `./data` | Путь к директории базы, файлов и кеша |
| `TZ` | `Europe/Moscow` | Часовой пояс контейнера |
| `PUID` / `PGID` | `1000` / `1000` | UID/GID владельца файлов в `/data` |
| `SESSION_SECRET` | авто (в памяти) | Ключ шифрования 2FA (`AES-256-GCM`) и подписи ссылок |
| `SESSION_TTL_DAYS` | `30` | Срок скользящей сессии в днях |
| `ADMIN_USERNAME` | `admin` | Логин администратора (при заданном `ADMIN_PASSWORD`) |
| `ADMIN_PASSWORD` | пусто | Если пусто — создание админа в браузере при первом запуске |
| `MAX_UPLOAD_MB` | `50` | Максимальный размер загружаемого файла в МБ |
| `RP_NAME` | `Chat` | Название приложения для WebAuthn / Passkey |
| `RP_ID` | домен запроса | Домен для WebAuthn (например, `chat.example.com`) |
| `PUBLIC_ORIGIN` | origin запроса | Публичный HTTPS-адрес (например, `https://chat.example.com`) |
| `ALLOWED_ORIGINS` | пусто | Доп. разрешённые origins через запятую |

---

## Сборка клиентов (GitHub Actions)

- **Android APK (Capacitor) и Windows Desktop (Electron)** — [`.github/workflows/build-and-release.yml`](./.github/workflows/build-and-release.yml) (`android-app/`, `windows-app/`). Обе сборки запускаются параллельно и автоматически публикуются в GitHub Releases.

---

## Локальная разработка

```bash
npm install
npm run icons   # перегенерация всех SVG / PNG / ICO логотипов
npm run dev     # Express + WebSocket + Vite на http://localhost:3000
npm run lint    # проверка TypeScript (tsc --noEmit)
npm run build   # продакшн-сборка фронта и dist/server.mjs
npm start       # запуск продакшн-сервера
```

---

## Смайлы Колобанга

Полный официальный HD-пак Колобанга (`101` анимированный смайл) встроен локально:
- `public/kolobanga/light/` — светлый скин (`hd_light_skin.zip`)
- `public/kolobanga/dark/` — тёмный скин (`hd_dark_skin.zip`)

Скин переключается автоматически при смене темы, а Service Worker кеширует просмотренные GIF офлайн.

---

## Резервное копирование

Для полного бэкапа достаточно копировать папку `/volume1/docker/chat/data` (например, через **Hyper Backup** на Synology).
