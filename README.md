<div align="center">
  <img src="./public/icon.svg" alt="Chat logo" width="84" height="84" />
  <h1>Chat</h1>
  <p>A fast, minimal self-hosted Telegram-style messenger powered by SQLite — chat only, zero clutter.</p>
  <p>
    <strong>English</strong> · <a href="./README.ru.md">Русский</a> · <a href="./README.es.md">Español</a>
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
  <img src="./docs/preview.png" alt="Chat Messenger Screenshot" width="100%" />
</p>

---

## Features

- **Telegram-Style UI** — responsive across desktop, tablets, and phones, with a minimalist custom vector logo and ready-made icon sets for **PWA**, **Android**, and **Windows**.
- **Simple Roles & Closed Access** — only `admin` and `user`. Self-registration is disabled: only administrators create accounts (first-run admin setup runs once on an empty database). Every user sees all members.
- **Direct & Group Chats** — create groups, edit title/description/avatar, clear entire chat history, delete individual messages, edit sent messages within **15 minutes**, replies, in-chat search, read receipts, and typing indicators.
- **Voice & Video Notes** — voice messages with waveform visualization and playback speed (`1x / 1.5x / 2x`), plus circular video notes up to 60 seconds.
- **Animated Kolobanga + Full Emoji Pack** — complete official HD **Kolobanga pack (101 animated GIFs)** with automatic **light** and **dark** skin switching based on the active theme, keyword search, jumbo borderless stickers when sending 1–3 smileys without text, message reactions, and a full 6-category Unicode Emoji picker.
- **7 Built-in Themes** — `Light`, `Dark`, `Coffee`, `Dracula`, `Monokai`, `Nord`, and `Midnight` with a quick theme switcher in the header.
- **Full-UI Typography & Scale** — choose font family (`Manrope`, `Rubik`, `IBM Plex`, `System`, `Mono`), font size (`12–22px`), and interface scale (`85–120%`) applied across the **entire UI** with live preview, plus **EN / RU / ES** language switching (single globe icon on the login page).
- **Fast Loading & Offline Queue** — **SQLite (WAL)** backend, client-side IndexedDB caching for chats/messages, and a persistent outbox send queue with automatic retry on reconnect.
- **Security** — sliding **30-day sessions** (`HttpOnly`), **2FA (TOTP + 8 one-time recovery codes)** with `AES-256-GCM` secret encryption, and **fingerprint / Face ID / Windows Hello login (Passkey / WebAuthn)**.
- **Notifications** — in-app toast alerts, browser/PWA notifications, native desktop notifications (Windows Electron app), and Android APK support (Capacitor).

---

## Storage Structure

All persistent data lives inside a single `/data` volume in a structured hierarchy (never a flat dump):

```text
data/
  db/chat.sqlite               # SQLite database (WAL mode)
  uploads/
    images/YYYY/MM/            # Uploaded images
    voice/YYYY/MM/             # Voice messages
    video/YYYY/MM/             # Circular video notes
    files/YYYY/MM/             # Documents and files
    avatars/<userId>/          # User and group avatars
  cache/
    thumbnails/                # Thumbnail cache
    temp/                      # Temporary upload staging (auto-cleaned)
    downloads/                 # Download cache
```

---

## Deploy on Synology NAS (DSM 7.2+ Container Manager)

Full Russian guide: [`DEPLOY_SYNOLOGY.md`](./DEPLOY_SYNOLOGY.md).

1. Create `/volume1/docker/chat/` and `/volume1/docker/chat/data/` in **File Station**.
2. Copy the project files into `/volume1/docker/chat/`.
3. Rename `.env.synology.example` to `.env` and fill in:
   - `PUID` / `PGID` — folder owner UID/GID (`id` over SSH, typically `1026:100`).
   - `SESSION_SECRET` — persistent random secret (`openssl rand -hex 32`) so **2FA** and signed media URLs survive container restarts.
   - `RP_ID` & `PUBLIC_ORIGIN` — your HTTPS domain (required for **Passkey / fingerprint** sign-in).
4. Open **Container Manager → Project → Create**, select `/volume1/docker/chat/` and `docker-compose.synology.yml`, then click **Build & Start**.
5. Configure a **Reverse Proxy (HTTPS + WebSocket)** in DSM (`Control Panel → Login Portal → Advanced → Reverse Proxy`) with custom **WebSocket** headers so microphone, camera, PWA, and Passkeys work properly.

## Deploy with Docker Compose

```bash
cp .env.synology.example .env
docker compose up -d --build
```

The server listens on `http://localhost:3000`. Health check endpoint: `GET /api/health`.

---

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Internal HTTP / WebSocket server port |
| `HOST_PORT` | `3032` | External port on Synology (`docker-compose.synology.yml`) |
| `DATA_DIR` | `/data` (Docker) / `./data` | Root directory for SQLite DB, uploads, and cache |
| `TZ` | `Europe/Moscow` | Container timezone |
| `PUID` / `PGID` | `1000` / `1000` | Owner UID/GID applied automatically to `/data` |
| `SESSION_SECRET` | auto (in-memory) | Key for 2FA encryption (`AES-256-GCM`) and signed URLs |
| `SESSION_TTL_DAYS` | `30` | Sliding session lifetime in days |
| `ADMIN_USERNAME` | `admin` | Default admin login (when `ADMIN_PASSWORD` is set) |
| `ADMIN_PASSWORD` | empty | Leave empty to set admin credentials in browser on first run |
| `MAX_UPLOAD_MB` | `50` | Maximum file upload size in MB |
| `RP_NAME` | `Chat` | Relying party name for WebAuthn / Passkeys |
| `RP_ID` | request host | WebAuthn domain (e.g. `chat.example.com`) |
| `PUBLIC_ORIGIN` | request origin | Public HTTPS origin (e.g. `https://chat.example.com`) |
| `ALLOWED_ORIGINS` | empty | Optional comma-separated extra allowed origins |

---

## Client Builds (GitHub Actions)

- **Android APK (Capacitor) & Windows Desktop (Electron)** — [`.github/workflows/build-and-release.yml`](./.github/workflows/build-and-release.yml) (`android-app/`, `windows-app/`). Both builds run in parallel and are automatically published to GitHub Releases.

---

## Local Development

```bash
npm install
npm run icons   # regenerate all SVG / PNG / ICO icons
npm run dev     # Express + WebSocket + Vite on http://localhost:3000
npm run lint    # TypeScript check (tsc --noEmit)
npm run build   # production frontend + dist/server.mjs bundle
npm start       # run production server
```

---

## Kolobanga Smileys

The complete official animated HD Kolobanga pack (`101` smileys) is bundled locally:
- `public/kolobanga/light/` — light theme skin (`hd_light_skin.zip`)
- `public/kolobanga/dark/` — dark themes skin (`hd_dark_skin.zip`)

Skins switch automatically when changing themes, and the Service Worker caches viewed GIFs offline.

---

## Backups

Back up `/volume1/docker/chat/data` (for example with **Synology Hyper Backup**) to preserve the SQLite database, uploads, avatars, and cache.
