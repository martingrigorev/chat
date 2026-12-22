<div align="center">
  <img src="./public/icon.svg" alt="Logotipo de Chat" width="84" height="84" />
  <h1>Chat</h1>
  <p>Un mensajero rápido y minimalista estilo Telegram autoalojado con SQLite: solo chat, sin complicaciones.</p>
  <p>
    <a href="./README.md">English</a> · <a href="./README.ru.md">Русский</a> · <strong>Español</strong>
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
  <img src="./docs/preview.png" alt="Captura de pantalla de Chat" width="100%" />
</p>

---

## Características

- **Interfaz estilo Telegram** — adaptable a escritorio, tabletas y móviles, con logotipo vectorial minimalista e iconos listos para **PWA**, **Android** y **Windows**.
- **Roles simples y acceso cerrado** — solo `admin` y `user`. El autorregistro está desactivado: únicamente el administrador crea usuarios (la configuración inicial del admin se ejecuta una sola vez con la base vacía). Todos ven a todos.
- **Chats privados y grupales** — creación de grupos, cambio de nombre, descripción y avatar, vaciar el chat completo, borrar mensajes individuales, editar mensajes enviados durante **15 minutos**, respuestas, búsqueda, confirmaciones de lectura e indicador de escritura.
- **Mensajes de voz y video** — notas de voz con forma de onda y velocidad (`1x / 1.5x / 2x`), además de videomensajes circulares de hasta 60 segundos.
- **Kolobanga animado + catálogo completo de Emoji** — paquete oficial HD **Kolobanga (101 GIF animados)** con cambio automático de aspecto **claro** y **oscuro** según el tema activo, búsqueda por palabra clave, stickers grandes sin fondo al enviar de 1 a 3 emoticonos sin texto, reacciones y catálogo completo de Emoji Unicode en 6 categorías.
- **7 temas integrados** — `Light`, `Dark`, `Coffee`, `Dracula`, `Monokai`, `Nord` y `Midnight` con selector rápido en la cabecera.
- **Tipografía, escala e idiomas** — elección de fuente (`Manrope`, `Rubik`, `IBM Plex`, `System`, `Mono`), tamaño (`12–22px`) y escala (`85–120%`) aplicados a **toda la interfaz** con vista previa en vivo, además de cambio entre **ES / EN / RU** (un solo icono de globo en la pantalla de acceso).
- **Alta velocidad y cola sin conexión** — **SQLite (WAL)**, caché local en IndexedDB para chats/mensajes y cola de envío persistente con reintento automático al recuperar conexión.
- **Seguridad** — sesión deslizante de **30 días** (`HttpOnly`), autenticación **2FA (TOTP + 8 códigos de respaldo de un solo uso)** con cifrado `AES-256-GCM` y acceso con huella / Face ID / Windows Hello (**Passkey / WebAuthn**).
- **Notificaciones** — alertas dentro de la app, notificaciones del navegador/PWA, notificaciones nativas en Windows (Electron) y soporte APK para Android (Capacitor).

---

## Estructura de almacenamiento

Todos los datos residen dentro de un único volumen `/data` organizado en carpetas (sin estructura plana):

```text
data/
  db/chat.sqlite               # Base de datos SQLite (WAL)
  uploads/
    images/YYYY/MM/            # Imágenes
    voice/YYYY/MM/             # Mensajes de voz
    video/YYYY/MM/             # Videomensajes circulares
    files/YYYY/MM/             # Documentos y archivos
    avatars/<userId>/          # Avatares de usuarios y grupos
  cache/
    thumbnails/                # Caché de miniaturas
    temp/                      # Zona temporal de subidas (autolimpieza)
    downloads/                 # Caché de descargas
```

---

## Despliegue en Synology NAS (DSM 7.2+ Container Manager)

Guía detallada (en ruso): [`DEPLOY_SYNOLOGY.md`](./DEPLOY_SYNOLOGY.md).

1. Crea `/volume1/docker/chat/` y `/volume1/docker/chat/data/` en **File Station**.
2. Copia los archivos del proyecto en `/volume1/docker/chat/`.
3. Renombra `.env.synology.example` a `.env` y completa:
   - `PUID` / `PGID` — propietario de la carpeta (`id` vía SSH, normalmente `1026:100`).
   - `SESSION_SECRET` — clave aleatoria fija (`openssl rand -hex 32`) para que **2FA** y los enlaces firmados se conserven tras reiniciar el contenedor.
   - `RP_ID` y `PUBLIC_ORIGIN` — tu dominio HTTPS (necesario para acceso con **huella / Passkey**).
4. Abre **Container Manager → Proyecto → Crear**, selecciona `/volume1/docker/chat/` y `docker-compose.synology.yml`, y pulsa **Compilar e iniciar**.
5. Configura un **Proxy inverso (HTTPS + WebSocket)** en DSM (`Panel de control → Portal de inicio de sesión → Avanzado → Proxy inverso`) con encabezados **WebSocket** para habilitar micrófono, cámara, PWA y Passkey.

## Despliegue con Docker Compose

```bash
cp .env.synology.example .env
docker compose up -d --build
```

La aplicación estará disponible en `http://localhost:3000`. Verificación de estado: `GET /api/health`.

---

## Variables de entorno

| Variable | Predeterminado | Descripción |
| --- | --- | --- |
| `PORT` | `3000` | Puerto interno del servidor HTTP / WebSocket |
| `HOST_PORT` | `3032` | Puerto externo en Synology (`docker-compose.synology.yml`) |
| `DATA_DIR` | `/data` (Docker) / `./data` | Directorio de base SQLite, archivos y caché |
| `TZ` | `Europe/Moscow` | Zona horaria del contenedor |
| `PUID` / `PGID` | `1000` / `1000` | UID/GID propietario aplicado automáticamente a `/data` |
| `SESSION_SECRET` | auto (en memoria) | Clave para cifrado 2FA (`AES-256-GCM`) y firma de URLs |
| `SESSION_TTL_DAYS` | `30` | Duración deslizante de la sesión en días |
| `ADMIN_USERNAME` | `admin` | Usuario administrador (si se define `ADMIN_PASSWORD`) |
| `ADMIN_PASSWORD` | vacío | Si está vacío, se configura en el navegador al iniciar |
| `MAX_UPLOAD_MB` | `50` | Tamaño máximo de archivo en MB |
| `RP_NAME` | `Chat` | Nombre del servicio para WebAuthn / Passkey |
| `RP_ID` | host de solicitud | Dominio para WebAuthn (ej. `chat.example.com`) |
| `PUBLIC_ORIGIN` | origen de solicitud | Origen público HTTPS (ej. `https://chat.example.com`) |
| `ALLOWED_ORIGINS` | vacío | Orígenes adicionales separados por comas |

---

## Compilación de clientes (GitHub Actions)

- **Android APK (Capacitor) y Windows Desktop (Electron)** — [`.github/workflows/build-and-release.yml`](./.github/workflows/build-and-release.yml) (`android-app/`, `windows-app/`). Ambas compilaciones se ejecutan en paralelo y se publican automáticamente en GitHub Releases.

---

## Desarrollo local

```bash
npm install
npm run icons   # regenera todos los iconos SVG / PNG / ICO
npm run dev     # Express + WebSocket + Vite en http://localhost:3000
npm run lint    # verificación TypeScript (tsc --noEmit)
npm run build   # compilación de producción y dist/server.mjs
npm start       # iniciar servidor de producción
```

---

## Emoticonos Kolobanga

El paquete oficial completo HD Kolobanga (`101` emoticonos animados) está incluido localmente:
- `public/kolobanga/light/` — versión clara (`hd_light_skin.zip`)
- `public/kolobanga/dark/` — versión oscura (`hd_dark_skin.zip`)

El aspecto cambia automáticamente al cambiar de tema y el Service Worker almacena en caché los GIF vistos para uso sin conexión.

---

## Copias de seguridad

Para respaldar todo (base SQLite, adjuntos, avatares y caché), basta con copiar `/volume1/docker/chat/data` (por ejemplo con **Synology Hyper Backup**).
