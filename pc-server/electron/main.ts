import { app, BrowserWindow, Tray, Menu, ipcMain } from 'electron';
import path from 'path';
import fs from 'fs';
import http from 'http';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import type { Key } from '@nut-tree-fork/nut-js';
import os from 'os';
import { DEFAULT_SHORTCUTS } from '../src/utils/presets';
import type { Shortcut } from '../src/utils/parser';

app.disableHardwareAcceleration();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isDev = process.env.VITE_DEV_SERVER_URL !== undefined;

let mainWindow: Electron.BrowserWindow | null = null;
let tray: Electron.Tray | null = null;
let httpServer: http.Server | null = null;
let uiServer: http.Server | null = null;
let uiPort: number | null = null;
let wss: WebSocketServer | null = null;
let expectedSecret: string | null = null;
let pairingInfo: { ip: string; port: number; secret: string; pcName: string } | null = null;

function resolveAssetPath(filename: string): string {
  const candidates = [
    path.join(__dirname, '../dist', filename),
    path.join(__dirname, '../public', filename),
    path.join(process.resourcesPath || '', filename),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return candidates[1];
}

function getPairingFilePath(): string {
  return path.join(app.getPath('userData'), 'pairing.json');
}

function getShortcutsFilePath(): string {
  return path.join(app.getPath('userData'), 'shortcuts.json');
}

function loadSavedSecret(): string | null {
  try {
    const file = getPairingFilePath();
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (typeof data?.secret === 'string' && data.secret.length >= 6) {
        return data.secret;
      }
    }
  } catch (err) {
    console.error('Failed to read saved pairing secret:', err);
  }
  return null;
}

function saveSecret(secret: string) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getPairingFilePath(), JSON.stringify({ secret }, null, 2));
  } catch (err) {
    console.error('Failed to persist pairing secret:', err);
  }
}

function generateSecret(): string {
  return crypto.randomBytes(6).toString('hex');
}

function ensurePairingInfo(forceNewSecret = false) {
  const ip = getLocalIp();
  const port = 8080;
  const pcName = os.hostname();
  let secret = forceNewSecret ? null : (pairingInfo?.secret || loadSavedSecret());
  if (!secret) {
    secret = generateSecret();
    saveSecret(secret);
  }
  expectedSecret = secret;
  pairingInfo = { ip, port, secret, pcName };
  return pairingInfo;
}

function loadSavedShortcuts(): Shortcut[] {
  try {
    const file = getShortcutsFilePath();
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (Array.isArray(data)) return data;
    }
  } catch (err) {
    console.error('Failed to load local shortcuts:', err);
  }
  return [...DEFAULT_SHORTCUTS];
}

function saveLocalShortcuts(list: Shortcut[]) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getShortcutsFilePath(), JSON.stringify(list, null, 2));
  } catch (err) {
    console.error('Failed to persist local shortcuts:', err);
  }
}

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

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function startLocalUiServer(): Promise<number> {
  if (uiPort !== null) return Promise.resolve(uiPort);

  const distDir = path.resolve(__dirname, '../dist');
  const serveOnPort = (port: number) =>
    new Promise<number>((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const rawUrl = (req.url || '/').split('?')[0];
        const relPath = rawUrl === '/' ? 'index.html' : rawUrl.replace(/^\/+/, '');
        let filePath = path.resolve(distDir, relPath);
        if (!filePath.startsWith(distDir)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(distDir, 'index.html');
        }
        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        fs.readFile(filePath, (err, content) => {
          if (err) {
            res.writeHead(500);
            res.end('Failed to load UI');
            return;
          }
          res.writeHead(200, { 'Content-Type': contentType });
          res.end(content);
        });
      });

      server.once('error', (err: NodeJS.ErrnoException) => {
        reject(err);
      });

      server.listen(port, 'localhost', () => {
        const addr = server.address();
        const assignedPort = typeof addr === 'object' && addr ? addr.port : port;
        uiServer = server;
        uiPort = assignedPort;
        console.log(`[FreeDeck] Packaged UI served on http://localhost:${assignedPort}`);
        resolve(assignedPort);
      });
    });

  return serveOnPort(47832).catch(() => serveOnPort(0));
}

async function openMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }

  if (!isDev && uiPort === null) {
    try {
      await startLocalUiServer();
    } catch (err) {
      console.error('Failed to start local UI server:', err);
    }
  }

  const iconPath = resolveAssetPath('tray_icon.png');
  mainWindow = new BrowserWindow({
    icon: iconPath,
    title: 'FreeDeck',
    autoHideMenuBar: true,
    width: 1120,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: true,
    },
  });

  if (isDev) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL!);
  } else if (uiPort !== null) {
    mainWindow.loadURL(`http://localhost:${uiPort}`);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.setMenu(null);

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show();
    const info = ensurePairingInfo();
    mainWindow?.webContents.send('pairing-info', info);
  });

  mainWindow.webContents.on('did-finish-load', () => {
    const info = ensurePairingInfo();
    mainWindow?.webContents.send('pairing-info', info);
    mainWindow?.webContents.send('shortcuts-updated', currentShortcuts);
    mainWindow?.webContents.send('clients-changed', authenticatedClients.size);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (uiServer) {
      uiServer.close();
      uiServer = null;
      uiPort = null;
    }
  });
}

let currentShortcuts: Shortcut[] = [...DEFAULT_SHORTCUTS];
let pendingCloudSync = false;
const authenticatedClients = new Set<WebSocket>();
let nutModulePromise: Promise<typeof import('@nut-tree-fork/nut-js')> | null = null;

function getNutModule() {
  if (!nutModulePromise) {
    nutModulePromise = import('@nut-tree-fork/nut-js').then((mod) => {
      mod.keyboard.config.autoDelayMs = 40;
      return mod;
    });
  }
  return nutModulePromise;
}

function broadcastShortcuts() {
  const payload = JSON.stringify({ type: 'SHORTCUTS', shortcuts: currentShortcuts });
  for (const client of authenticatedClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

function notifyClientCount() {
  mainWindow?.webContents.send('clients-changed', authenticatedClients.size);
}

function updateShortcuts(list: Shortcut[], notifyRenderer: boolean) {
  currentShortcuts = list;
  saveLocalShortcuts(currentShortcuts);
  broadcastShortcuts();
  if (notifyRenderer) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('shortcuts-updated', currentShortcuts);
    } else {
      pendingCloudSync = true;
    }
  }
}

const KEY_ALIAS_NAME_MAP: Record<string, keyof typeof Key> = {
  alt: 'LeftAlt',
  leftalt: 'LeftAlt',
  rightalt: 'RightAlt',
  altgr: 'RightAlt',
  ctrl: 'LeftControl',
  control: 'LeftControl',
  leftctrl: 'LeftControl',
  leftcontrol: 'LeftControl',
  rightctrl: 'RightControl',
  rightcontrol: 'RightControl',
  strg: 'LeftControl',
  shift: 'LeftShift',
  leftshift: 'LeftShift',
  rightshift: 'RightShift',
  super: 'LeftWin',
  win: 'LeftWin',
  windows: 'LeftWin',
  leftwin: 'LeftWin',
  leftsuper: 'LeftWin',
  meta: 'LeftWin',
  cmd: 'LeftWin',
  tab: 'Tab',
  enter: 'Return',
  return: 'Return',
  esc: 'Escape',
  escape: 'Escape',
  space: 'Space',
  spacebar: 'Space',
  backspace: 'Backspace',
  del: 'Delete',
  delete: 'Delete',
  ins: 'Insert',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pgup: 'PageUp',
  pagedown: 'PageDown',
  pgdn: 'PageDown',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
  print: 'Print',
  printscreen: 'Print',
  capslock: 'CapsLock',
  audioplay: 'AudioPlay',
  play: 'AudioPlay',
  playpause: 'AudioPlay',
  mediaplaypause: 'AudioPlay',
  audiopause: 'AudioPause',
  pause: 'AudioPause',
  audiostop: 'AudioStop',
  stop: 'AudioStop',
  audionext: 'AudioNext',
  next: 'AudioNext',
  nexttrack: 'AudioNext',
  audioprev: 'AudioPrev',
  prev: 'AudioPrev',
  prevtrack: 'AudioPrev',
  previous: 'AudioPrev',
  audiovolup: 'AudioVolUp',
  volup: 'AudioVolUp',
  volumeup: 'AudioVolUp',
  audiovoldown: 'AudioVolDown',
  voldown: 'AudioVolDown',
  volumedown: 'AudioVolDown',
  audiomute: 'AudioMute',
  mute: 'AudioMute',
  volumemute: 'AudioMute',
  ',': 'Comma',
  comma: 'Comma',
  '.': 'Period',
  period: 'Period',
  '/': 'Slash',
  slash: 'Slash',
  '-': 'Minus',
  minus: 'Minus',
  '=': 'Equal',
  equal: 'Equal',
  '[': 'LeftBracket',
  ']': 'RightBracket',
  '\\': 'Backslash',
  ';': 'Semicolon',
  "'": 'Quote',
  '`': 'Grave',
};

function parseKeysToNutKeys(keysStr: string, KeyEnum: typeof Key): Key[] {
  if (!keysStr || !keysStr.trim()) {
    throw new Error('Empty shortcut keys');
  }

  const tokens = keysStr
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean);

  const mapped: Key[] = [];
  for (const token of tokens) {
    const normalized = token.toLowerCase().replace(/[\s_-]+/g, '');
    const aliasName = KEY_ALIAS_NAME_MAP[normalized] ?? KEY_ALIAS_NAME_MAP[token.toLowerCase()];
    if (aliasName !== undefined) {
      mapped.push(KeyEnum[aliasName]);
      continue;
    }
    if (/^[a-z]$/i.test(token)) {
      const upper = token.toUpperCase() as keyof typeof Key;
      if (KeyEnum[upper] !== undefined) {
        mapped.push(KeyEnum[upper]);
        continue;
      }
    }
    if (/^[0-9]$/.test(token)) {
      const numKey = `Num${token}` as keyof typeof Key;
      if (KeyEnum[numKey] !== undefined) {
        mapped.push(KeyEnum[numKey]);
        continue;
      }
    }
    if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(token)) {
      const fnKey = token.toUpperCase() as keyof typeof Key;
      if (KeyEnum[fnKey] !== undefined) {
        mapped.push(KeyEnum[fnKey]);
        continue;
      }
    }
    const exactMatch = (Object.keys(KeyEnum) as Array<keyof typeof Key>).find(
      (k) => k.toLowerCase() === token.toLowerCase() && typeof KeyEnum[k] === 'number'
    );
    if (exactMatch !== undefined) {
      mapped.push(KeyEnum[exactMatch]);
      continue;
    }
    throw new Error(`Unsupported key token: "${token}"`);
  }

  return mapped;
}

async function executeKeyShortcut(keysStr: string) {
  const nut = await getNutModule();
  const keys = parseKeysToNutKeys(keysStr, nut.Key);
  await nut.keyboard.type(...keys);
}

ipcMain.handle('get-pairing-info', () => {
  return ensurePairingInfo();
});

ipcMain.handle('regenerate-secret', () => {
  const info = ensurePairingInfo(true);
  for (const client of authenticatedClients) {
    try {
      client.close(4001, 'Pairing secret regenerated');
    } catch {
      // ignore
    }
  }
  authenticatedClients.clear();
  notifyClientCount();
  mainWindow?.webContents.send('pairing-info', info);
  return info;
});

ipcMain.handle('get-shortcuts', () => {
  return currentShortcuts;
});

ipcMain.handle('get-client-count', () => {
  return authenticatedClients.size;
});

ipcMain.handle('consume-pending-cloud-sync', () => {
  const wasPending = pendingCloudSync;
  pendingCloudSync = false;
  return wasPending;
});

ipcMain.on('set-uid', (event, secret) => {
  expectedSecret = secret;
});

ipcMain.on('sync-shortcuts', (event, list) => {
  if (Array.isArray(list)) {
    updateShortcuts(list, false);
  }
});

function setupTray() {
  tray = new Tray(resolveAssetPath('tray_icon.png'));
  
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Open FreeDeck', click: () => { void openMainWindow(); } },
    { label: 'Quit', click: () => {
      app.isQuitting = true;
      app.quit();
    }}
  ]);
  
  tray.setToolTip('FreeDeck PC Server');
  tray.setContextMenu(contextMenu);
  
  tray.on('click', () => {
    void openMainWindow();
  });
}

function setupWebSocket() {
  httpServer = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, app: 'FreeDeck', pcName: os.hostname(), port: 8080 }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('FreeDeck PC Server is running on port 8080.');
  });

  wss = new WebSocketServer({ server: httpServer });
  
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
            authenticatedClients.add(ws);
            notifyClientCount();
            console.log(`[WebSocket] Client ${clientIp} authenticated securely!`);
            ws.send(JSON.stringify({ type: 'AUTH_SUCCESS', pcName: os.hostname() }));
          } else {
            console.log(`[WebSocket] Client ${clientIp} authentication failed. Closing connection.`);
            ws.close(4003, 'Invalid pairing secret');
          }
          return;
        }
        
        if (cmd.type === 'GET_SHORTCUTS') {
          console.log(`[WebSocket] Sending ${currentShortcuts.length} shortcuts to client.`);
          ws.send(JSON.stringify({ type: 'SHORTCUTS', shortcuts: currentShortcuts }));
        } else if (cmd.type === 'ADD_SHORTCUT') {
          const folder = String(cmd.folder || 'General').trim() || 'General';
          const keys = String(cmd.keys || '').trim();
          const command = String(cmd.command || '').trim();
          if (!keys || !command) {
            ws.send(JSON.stringify({ type: 'SHORTCUT_ERROR', error: 'Keys and label are required.' }));
            return;
          }
          const created: Shortcut = {
            id: `mob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            folder,
            keys,
            command,
          };
          console.log('[WebSocket] Added shortcut from phone:', created);
          updateShortcuts([created, ...currentShortcuts], true);
        } else if (cmd.type === 'DELETE_SHORTCUT') {
          const targetId = String(cmd.id || '');
          if (targetId) {
            console.log('[WebSocket] Deleted shortcut from phone:', targetId);
            updateShortcuts(currentShortcuts.filter((s) => s.id !== targetId), true);
          }
        } else if (cmd.type === 'KEY_PRESS') {
          console.log('[WebSocket] Executing shortcut:', cmd.keys, cmd.command);
          try {
            await executeKeyShortcut(cmd.keys);
            ws.send(JSON.stringify({
              type: 'EXEC_RESULT',
              ok: true,
              id: cmd.id,
              keys: cmd.keys,
              command: cmd.command,
            }));
          } catch (execErr: any) {
            console.error('[WebSocket] Shortcut execution failed:', execErr);
            ws.send(JSON.stringify({
              type: 'EXEC_RESULT',
              ok: false,
              id: cmd.id,
              keys: cmd.keys,
              command: cmd.command,
              error: execErr?.message || 'Failed to execute key shortcut',
            }));
          }
        }
      } catch (e) {
        console.error('Error parsing command', e);
      }
    });

    ws.on('close', () => {
      if (authenticatedClients.delete(ws)) {
        notifyClientCount();
      }
      console.log(`[WebSocket] Client ${clientIp} disconnected.`);
    });
  });

  httpServer.listen(8080, '0.0.0.0', () => {
    console.log('[FreeDeck] Server listening on 0.0.0.0:8080');
  });
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    void openMainWindow();
  });

  app.on('window-all-closed', (e: Event) => {
    e.preventDefault();
  });

  app.whenReady().then(async () => {
    currentShortcuts = loadSavedShortcuts();
    if (!isDev) {
      app.setLoginItemSettings({
        openAtLogin: true,
        path: app.getPath('exe'),
        args: ['--minimized'],
      });
    }
    try { setupTray(); } catch(e) { console.error('Tray setup failed', e); }
    setupWebSocket();
    if (!process.argv.includes('--minimized')) {
      await openMainWindow();
    }
  });

  app.on('will-quit', () => {
    uiServer?.close();
    httpServer?.close();
  });
}

declare namespace Electron {
  interface App {
    isQuitting: boolean;
  }
}
app.isQuitting = false;
