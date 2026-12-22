const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, nativeImage, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_ID = 'app.chat.messenger.desktop';
app.setAppUserModelId(APP_ID);

const configPath = () => path.join(app.getPath('userData'), 'config.json');

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf-8'));
  } catch {
    return { serverUrl: '' };
  }
}

function saveConfig(cfg) {
  try {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true });
    fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2), 'utf-8');
  } catch {
    // ignore
  }
}

let mainWindow = null;
let tray = null;
let isQuitting = false;
let unreadCount = 0;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function getIconPath() {
  const ico = path.join(__dirname, 'assets', 'icon.ico');
  const png = path.join(__dirname, 'assets', 'icon.png');
  return fs.existsSync(ico) ? ico : png;
}

function loadChatOrSetup() {
  if (!mainWindow) return;
  const cfg = loadConfig();
  if (cfg.serverUrl && /^https?:\/\//i.test(cfg.serverUrl)) {
    mainWindow.loadURL(cfg.serverUrl).catch(() => {
      mainWindow.loadFile(path.join(__dirname, 'server-config.html'));
    });
  } else {
    mainWindow.loadFile(path.join(__dirname, 'server-config.html'));
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 380,
    minHeight: 540,
    title: 'Chat',
    icon: getIconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Grant camera, microphone, and notification permissions cleanly
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, permission, callback) => {
    const allowed = ['media', 'mediaKeySystem', 'notifications', 'clipboard-read', 'clipboard-sanitized-write'];
    callback(allowed.includes(permission));
  });

  // Open external links in system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Close to tray so Windows notifications keep arriving in background
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('focus', () => {
    mainWindow.flashFrame(false);
  });

  // Keep zoom strictly identical to Web / APK rendering
  mainWindow.webContents.on('did-finish-load', () => {
    try {
      mainWindow.webContents.setZoomFactor(1);
      void mainWindow.webContents.setVisualZoomLevelLimits(1, 1);
    } catch {
      // ignore
    }
  });

  loadChatOrSetup();
}

function createTray() {
  const iconFile = path.join(__dirname, 'assets', 'tray-icon.png');
  const trayImg = nativeImage.createFromPath(fs.existsSync(iconFile) ? iconFile : getIconPath());
  tray = new Tray(trayImg);
  tray.setToolTip('Chat');

  const updateMenu = () => {
    const menu = Menu.buildFromTemplate([
      {
        label: unreadCount > 0 ? `Открыть Chat (${unreadCount})` : 'Открыть Chat',
        click: () => {
          mainWindow?.show();
          mainWindow?.focus();
        },
      },
      {
        label: 'Настроить адрес сервера',
        click: () => {
          mainWindow?.show();
          mainWindow?.loadFile(path.join(__dirname, 'server-config.html'));
        },
      },
      { type: 'separator' },
      {
        label: 'Выход',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
  };

  updateMenu();
  tray.on('click', () => {
    if (mainWindow?.isVisible()) {
      mainWindow.focus();
    } else {
      mainWindow?.show();
      mainWindow?.focus();
    }
  });

  tray.updateBadgeMenu = updateMenu;
}

ipcMain.on('chat:notify', (_ev, payload) => {
  if (!Notification.isSupported()) return;
  const title = String(payload?.title || 'Chat');
  const body = String(payload?.body || 'Новое сообщение');
  const n = new Notification({
    title,
    body,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    silent: false,
  });
  n.on('click', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
  n.show();
  if (mainWindow && !mainWindow.isFocused()) {
    mainWindow.flashFrame(true);
  }
});

ipcMain.on('chat:badge', (_ev, count) => {
  unreadCount = Math.max(0, Number(count) || 0);
  if (tray) {
    tray.setToolTip(unreadCount > 0 ? `Chat — ${unreadCount} непрочитанных` : 'Chat');
    tray.updateBadgeMenu?.();
  }
  if (mainWindow && typeof app.setBadgeCount === 'function') {
    app.setBadgeCount(unreadCount);
  }
});

ipcMain.handle('chat:get-server-url', () => loadConfig().serverUrl || '');
ipcMain.handle('chat:set-server-url', (_ev, url) => {
  let clean = String(url || '').trim().replace(/\/+$/, '');
  if (clean && !/^https?:\/\//i.test(clean)) {
    const isLocalIp = /^(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/i.test(clean);
    clean = `${isLocalIp ? 'http' : 'https'}://${clean}`;
  }
  clean = clean.replace(/\/api$/i, '').replace(/\/+$/, '');
  if (clean) {
    new URL(clean); // validate URL format
  }
  saveConfig({ serverUrl: clean });
  if (clean && mainWindow) {
    void mainWindow.loadURL(clean);
  }
  return clean;
});

app.whenReady().then(() => {
  createWindow();
  createTray();
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
