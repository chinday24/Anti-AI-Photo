const { app, BrowserWindow, shell, Menu, ipcMain, powerSaveBlocker, screen, session } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let powerBlockerId = null;
let localServer = null;
let localServerUrl = null;

const PREFERRED_LOCAL_PORT = 47831;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function startStaticServer(distDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://localhost');
        let relPath = decodeURIComponent(reqUrl.pathname);
        if (relPath === '/' || relPath === '') {
          relPath = '/index.html';
        }
        const safePath = path.normalize(path.join(distDir, relPath));
        if (!safePath.startsWith(distDir)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        let targetPath = safePath;
        if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
          targetPath = path.join(distDir, 'index.html');
        }
        const ext = path.extname(targetPath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        const data = fs.readFileSync(targetPath);
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
        });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end('Not found');
      }
    });

    const listenOnPort = (port) => {
      server.once('error', (err) => {
        if (port !== 0 && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
          listenOnPort(0);
        } else {
          reject(err);
        }
      });
      server.listen(port, 'localhost', () => {
        const addr = server.address();
        const resolvedPort = typeof addr === 'object' && addr ? addr.port : port;
        localServer = server;
        localServerUrl = `http://localhost:${resolvedPort}`;
        resolve(localServerUrl);
      });
    };

    listenOnPort(PREFERRED_LOCAL_PORT);
  });
}

// Windows 500-1200 photo performance flags: 6GB JS heap + GPU rasterization + never throttle in background
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=6144');
app.commandLine.appendSwitch('enable-webgl');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

function getWindowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  const defaults = { width: 1440, height: 900, isMaximized: false };
  try {
    const raw = fs.readFileSync(getWindowStatePath(), 'utf8');
    const parsed = JSON.parse(raw);
    const width = Number.isFinite(parsed.width) ? Math.max(760, parsed.width) : defaults.width;
    const height = Number.isFinite(parsed.height) ? Math.max(540, parsed.height) : defaults.height;
    const isMaximized = Boolean(parsed.isMaximized);

    if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      const displays = screen.getAllDisplays();
      const visibleOnScreen = displays.some((d) => {
        const b = d.workArea;
        return (
          parsed.x + 80 > b.x &&
          parsed.x < b.x + b.width - 80 &&
          parsed.y + 40 > b.y &&
          parsed.y < b.y + b.height - 40
        );
      });
      if (visibleOnScreen) {
        return { x: parsed.x, y: parsed.y, width, height, isMaximized };
      }
    }
    return { width, height, isMaximized };
  } catch {
    return defaults;
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const isMaximized = win.isMaximized();
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(
      getWindowStatePath(),
      JSON.stringify({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        isMaximized,
      }),
      'utf8'
    );
  } catch {
    // ignore write failures
  }
}

function isAuthPopupUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (
      u.hostname === 'accounts.google.com' ||
      u.hostname.endsWith('.firebaseapp.com') ||
      u.hostname.endsWith('.google.com') ||
      u.hostname.endsWith('.googleapis.com') ||
      u.hostname === 'localhost' ||
      u.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function clampZoom(factor) {
  return Math.max(0.7, Math.min(1.5, Number(factor.toFixed(2))));
}

function createWindow() {
  const state = loadWindowState();

  mainWindow = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 760,
    minHeight: 540,
    resizable: true,
    maximizable: true,
    minimizable: true,
    fullscreenable: true,
    frame: true,
    backgroundColor: '#0B0B0C',
    title: 'Anti AI Photo — Đóng dấu, Resize & Bảo vệ bản quyền (© Chinh)',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow) return;
    if (state.isMaximized) {
      mainWindow.maximize();
    }
    mainWindow.show();
  });

  // Save window size / position smoothly when user resizes or closes
  let saveTimer = null;
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveWindowState(mainWindow), 300);
  };
  mainWindow.on('resize', scheduleSave);
  mainWindow.on('move', scheduleSave);
  mainWindow.on('maximize', scheduleSave);
  mainWindow.on('unmaximize', scheduleSave);
  mainWindow.on('close', () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveWindowState(mainWindow);
  });

  // Built-in window zoom & fullscreen shortcuts (Ctrl +, Ctrl -, Ctrl 0, F11)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !mainWindow) return;
    if (input.key === 'F11') {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      return;
    }
    if (input.control || input.meta) {
      if (input.key === '=' || input.key === '+') {
        event.preventDefault();
        mainWindow.webContents.setZoomFactor(
          clampZoom(mainWindow.webContents.getZoomFactor() + 0.1)
        );
      } else if (input.key === '-') {
        event.preventDefault();
        mainWindow.webContents.setZoomFactor(
          clampZoom(mainWindow.webContents.getZoomFactor() - 0.1)
        );
      } else if (input.key === '0') {
        event.preventDefault();
        mainWindow.webContents.setZoomFactor(1.0);
      }
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          minWidth: 400,
          minHeight: 500,
          resizable: true,
          backgroundColor: '#141416',
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  const devUrl = process.env.ELECTRON_DEV_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else if (localServerUrl) {
    void mainWindow.loadURL(localServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (powerBlockerId !== null && powerSaveBlocker.isStarted(powerBlockerId)) {
      powerSaveBlocker.stop(powerBlockerId);
      powerBlockerId = null;
    }
  });
}

// IPC handlers for safe desktop controls & preventing Windows sleep during 500-1200 photo exports
ipcMain.on('desktop:set-export-active', (_event, active) => {
  if (active) {
    if (powerBlockerId === null || !powerSaveBlocker.isStarted(powerBlockerId)) {
      powerBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    }
  } else if (powerBlockerId !== null && powerSaveBlocker.isStarted(powerBlockerId)) {
    powerSaveBlocker.stop(powerBlockerId);
    powerBlockerId = null;
  }
});

ipcMain.handle('desktop:zoom-step', (_event, delta) => {
  if (!mainWindow) return 1;
  const next = clampZoom(mainWindow.webContents.getZoomFactor() + Number(delta || 0));
  mainWindow.webContents.setZoomFactor(next);
  return next;
});

ipcMain.handle('desktop:zoom-reset', () => {
  if (!mainWindow) return 1;
  mainWindow.webContents.setZoomFactor(1.0);
  return 1;
});

ipcMain.handle('desktop:toggle-maximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }
  mainWindow.maximize();
  return true;
});

ipcMain.handle('desktop:toggle-fullscreen', () => {
  if (!mainWindow) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  // Clean Electron token from User-Agent so Google Sign-In popup works without browser restrictions
  try {
    const defaultUA = session.defaultSession.getUserAgent();
    const cleanedUA = defaultUA.replace(/Electron\/[^\s]+\s*/i, '');
    session.defaultSession.setUserAgent(cleanedUA);
  } catch {
    // ignore if unavailable
  }

  if (!process.env.ELECTRON_DEV_URL) {
    const distDir = path.join(__dirname, '..', 'dist');
    try {
      await startStaticServer(distDir);
    } catch {
      localServerUrl = null;
    }
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('will-quit', () => {
  if (localServer) {
    try {
      localServer.close();
    } catch {
      // ignore
    }
    localServer = null;
  }
});

app.on('window-all-closed', () => {
  if (powerBlockerId !== null && powerSaveBlocker.isStarted(powerBlockerId)) {
    powerSaveBlocker.stop(powerBlockerId);
    powerBlockerId = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
