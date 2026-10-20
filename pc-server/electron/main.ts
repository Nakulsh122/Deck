import { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';
import { keyboard, Key, mouse, Point } from '@nut-tree-fork/nut-js';
import os from 'os';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isDev = process.env.VITE_DEV_SERVER_URL !== undefined;

let mainWindow: Electron.BrowserWindow | null = null;
let tray: Electron.Tray | null = null;
let wss: WebSocketServer | null = null;
let expectedSecret: string | null = null;

function getLocalIp(): string {
  const interfaces = os.networkInterfaces();
  const candidates: { name: string; address: string; score: number }[] = [];
  const virtualRegex = /(warp|cloudflare|vpn|virtual|vmware|vbox|hyper-v|tap|tun|docker|wsl)/i;
  const wifiEthRegex = /(wi-fi|wlan|wireless|ethernet|eth|en0|en1)/i;

  for (const name in interfaces) {
    const iface = interfaces[name];
    if (!iface) continue;
    for (let i = 0; i < iface.length; i++) {
      const alias = iface[i];
      if (alias.family === 'IPv4' && !alias.internal && alias.address !== '127.0.0.1') {
        let score = 0;
        if (wifiEthRegex.test(name)) score += 100;
        if (virtualRegex.test(name)) score -= 100;
        if (alias.address.startsWith('192.168.') || alias.address.startsWith('10.')) score += 50;
        candidates.push({ name, address: alias.address, score });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  console.log('Selected local IP candidate:', candidates[0]);
  return candidates[0]?.address || '127.0.0.1';
}

function createWindow() {
  mainWindow = new BrowserWindow({
    icon: path.join(__dirname, '../public/tray_icon.jpg'),
    title: 'Free Deck',
    autoHideMenuBar: true,
    width: 1200,
    height: 900,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  if (isDev) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL!);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.setMenu(null);

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show();
    const ip = getLocalIp();
    const port = 8080;
    const secret = Math.random().toString(36).substring(2, 15);
    expectedSecret = secret; // Set the expected secret for WebSocket
    // Send raw IP/Port/Secret to React UI
    mainWindow?.webContents.send('pairing-info', { ip, port, secret });
  });

  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

let currentShortcuts: any[] = [];

ipcMain.on('set-uid', (event, secret) => {
  expectedSecret = secret;
});

ipcMain.on('sync-shortcuts', (event, list) => {
  currentShortcuts = list;
});

function setupTray() {
  tray = new Tray(path.join(__dirname, '../public/tray_icon.jpg'));
  
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Show App', click: () => mainWindow?.show() },
    { label: 'Quit', click: () => {
      app.isQuitting = true;
      app.quit();
    }}
  ]);
  
  tray.setToolTip('Deck PC Server');
  tray.setContextMenu(contextMenu);
  
  tray.on('click', () => {
    mainWindow?.show();
  });
}

function setupWebSocket() {
  wss = new WebSocketServer({ port: 8080 });
  
  wss.on('connection', (ws, req) => {
    const clientIp = req.socket.remoteAddress;
    console.log(`[WebSocket] Incoming connection from ${clientIp}. Waiting for authentication...`);
    let authenticated = false;

    ws.on('message', async (message) => {
      try {
        const cmd = JSON.parse(message.toString());

        if (!authenticated) {
          if (cmd.type === 'AUTH' && expectedSecret && cmd.secret === expectedSecret) {
            authenticated = true;
            console.log(`[WebSocket] Client ${clientIp} authenticated securely!`);
            ws.send(JSON.stringify({ type: 'AUTH_SUCCESS' }));
          } else {
            console.log(`[WebSocket] Client ${clientIp} authentication failed. Closing connection.`);
            ws.close();
          }
          return;
        }
        
        if (cmd.type === 'GET_SHORTCUTS') {
          console.log(`[WebSocket] Sending ${currentShortcuts.length} shortcuts to client.`);
          ws.send(JSON.stringify({ type: 'SHORTCUTS', shortcuts: currentShortcuts }));
        } else if (cmd.type === 'KEY_PRESS') {
          console.log('[WebSocket] Key pressed:', cmd.keys, cmd.command);
        }
      } catch (e) {
        console.error('Error parsing command', e);
      }
    });

    ws.on('close', () => {
      console.log(`[WebSocket] Client ${clientIp} disconnected.`);
    });
  });
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.on('window-all-closed', (e: Event) => {
    e.preventDefault();
  });

  app.whenReady().then(() => {
    app.setLoginItemSettings({
      openAtLogin: true,
      path: app.getPath('exe')
    });
    createWindow();
    try { setupTray(); } catch(e) { console.error('Tray setup failed', e); }
    setupWebSocket();
  });
}

declare namespace Electron {
  interface App {
    isQuitting: boolean;
  }
}
app.isQuitting = false;
