import { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { keyboard, Key } from '@nut-tree-fork/nut-js';
import os from 'os';
import { DEFAULT_SHORTCUTS } from '../src/utils/presets';
import type { Shortcut } from '../src/utils/parser';

keyboard.config.autoDelayMs = 40;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isDev = process.env.VITE_DEV_SERVER_URL !== undefined;

let mainWindow: Electron.BrowserWindow | null = null;
let tray: Electron.Tray | null = null;
let wss: WebSocketServer | null = null;
let expectedSecret: string | null = null;
let pairingInfo: { ip: string; port: number; secret: string } | null = null;

function ensurePairingInfo() {
  if (!pairingInfo) {
    const ip = getLocalIp();
    const port = 8080;
    const secret = Math.random().toString(36).substring(2, 15);
    expectedSecret = secret;
    pairingInfo = { ip, port, secret };
  }
  return pairingInfo;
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
    const info = ensurePairingInfo();
    // Send raw IP/Port/Secret to React UI
    mainWindow?.webContents.send('pairing-info', info);
  });

  mainWindow.webContents.on('did-finish-load', () => {
    const info = ensurePairingInfo();
    mainWindow?.webContents.send('pairing-info', info);
  });

  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

let currentShortcuts: Shortcut[] = [...DEFAULT_SHORTCUTS];
const authenticatedClients = new Set<WebSocket>();

const KEY_ALIAS_MAP: Record<string, Key> = {
  alt: Key.LeftAlt,
  leftalt: Key.LeftAlt,
  rightalt: Key.RightAlt,
  altgr: Key.RightAlt,
  ctrl: Key.LeftControl,
  control: Key.LeftControl,
  leftctrl: Key.LeftControl,
  leftcontrol: Key.LeftControl,
  rightctrl: Key.RightControl,
  rightcontrol: Key.RightControl,
  strg: Key.LeftControl,
  shift: Key.LeftShift,
  leftshift: Key.LeftShift,
  rightshift: Key.RightShift,
  super: Key.LeftWin,
  win: Key.LeftWin,
  windows: Key.LeftWin,
  leftwin: Key.LeftWin,
  leftsuper: Key.LeftWin,
  meta: Key.LeftWin,
  cmd: Key.LeftWin,
  tab: Key.Tab,
  enter: Key.Return,
  return: Key.Return,
  esc: Key.Escape,
  escape: Key.Escape,
  space: Key.Space,
  spacebar: Key.Space,
  backspace: Key.Backspace,
  del: Key.Delete,
  delete: Key.Delete,
  ins: Key.Insert,
  insert: Key.Insert,
  home: Key.Home,
  end: Key.End,
  pageup: Key.PageUp,
  pgup: Key.PageUp,
  pagedown: Key.PageDown,
  pgdn: Key.PageDown,
  up: Key.Up,
  arrowup: Key.Up,
  down: Key.Down,
  arrowdown: Key.Down,
  left: Key.Left,
  arrowleft: Key.Left,
  right: Key.Right,
  arrowright: Key.Right,
  print: Key.Print,
  printscreen: Key.Print,
  capslock: Key.CapsLock,
  audioplay: Key.AudioPlay,
  play: Key.AudioPlay,
  playpause: Key.AudioPlay,
  mediaplaypause: Key.AudioPlay,
  audiopause: Key.AudioPause,
  pause: Key.AudioPause,
  audiostop: Key.AudioStop,
  stop: Key.AudioStop,
  audionext: Key.AudioNext,
  next: Key.AudioNext,
  nexttrack: Key.AudioNext,
  audioprev: Key.AudioPrev,
  prev: Key.AudioPrev,
  prevtrack: Key.AudioPrev,
  previous: Key.AudioPrev,
  audiovolup: Key.AudioVolUp,
  volup: Key.AudioVolUp,
  volumeup: Key.AudioVolUp,
  audiovoldown: Key.AudioVolDown,
  voldown: Key.AudioVolDown,
  volumedown: Key.AudioVolDown,
  audiomute: Key.AudioMute,
  mute: Key.AudioMute,
  volumemute: Key.AudioMute,
  ',': Key.Comma,
  comma: Key.Comma,
  '.': Key.Period,
  period: Key.Period,
  '/': Key.Slash,
  slash: Key.Slash,
  '-': Key.Minus,
  minus: Key.Minus,
  '=': Key.Equal,
  equal: Key.Equal,
  '[': Key.LeftBracket,
  ']': Key.RightBracket,
  '\\': Key.Backslash,
  ';': Key.Semicolon,
  "'": Key.Quote,
  '`': Key.Grave,
};

function parseKeysToNutKeys(keysStr: string): Key[] {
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
    if (KEY_ALIAS_MAP[normalized] !== undefined) {
      mapped.push(KEY_ALIAS_MAP[normalized]);
      continue;
    }
    if (KEY_ALIAS_MAP[token.toLowerCase()] !== undefined) {
      mapped.push(KEY_ALIAS_MAP[token.toLowerCase()]);
      continue;
    }
    if (/^[a-z]$/i.test(token)) {
      const upper = token.toUpperCase() as keyof typeof Key;
      if (Key[upper] !== undefined) {
        mapped.push(Key[upper]);
        continue;
      }
    }
    if (/^[0-9]$/.test(token)) {
      const numKey = `Num${token}` as keyof typeof Key;
      if (Key[numKey] !== undefined) {
        mapped.push(Key[numKey]);
        continue;
      }
    }
    if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(token)) {
      const fnKey = token.toUpperCase() as keyof typeof Key;
      if (Key[fnKey] !== undefined) {
        mapped.push(Key[fnKey]);
        continue;
      }
    }
    const exactMatch = (Object.keys(Key) as Array<keyof typeof Key>).find(
      (k) => k.toLowerCase() === token.toLowerCase() && typeof Key[k] === 'number'
    );
    if (exactMatch !== undefined) {
      mapped.push(Key[exactMatch]);
      continue;
    }
    throw new Error(`Unsupported key token: "${token}"`);
  }

  return mapped;
}

async function executeKeyShortcut(keysStr: string) {
  const keys = parseKeysToNutKeys(keysStr);
  await keyboard.type(...keys);
}

ipcMain.handle('get-pairing-info', () => {
  return ensurePairingInfo();
});

ipcMain.on('set-uid', (event, secret) => {
  expectedSecret = secret;
});

ipcMain.on('sync-shortcuts', (event, list) => {
  currentShortcuts = Array.isArray(list) && list.length > 0 ? list : [...DEFAULT_SHORTCUTS];
  const payload = JSON.stringify({ type: 'SHORTCUTS', shortcuts: currentShortcuts });
  for (const client of authenticatedClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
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
            authenticatedClients.add(ws);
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
      authenticatedClients.delete(ws);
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
