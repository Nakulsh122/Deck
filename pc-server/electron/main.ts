import { app, BrowserWindow, Tray, Menu, ipcMain, clipboard } from 'electron';
import path from 'path';
import fs from 'fs';
import http from 'http';
import https from 'https';
import crypto from 'crypto';
import { execFile, spawn, type ChildProcess } from 'child_process';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import Bonjour from 'bonjour-service';
import type { Key } from '@nut-tree-fork/nut-js';
import os from 'os';
import { DEFAULT_SHORTCUTS } from '../src/utils/presets';
import type { Shortcut } from '../src/utils/parser';

app.disableHardwareAcceleration();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isDev = process.env.VITE_DEV_SERVER_URL !== undefined;

export interface EndpointCandidate {
  url: string;
  kind: 'lan' | 'mdns' | 'vpn' | 'tunnel';
  label: string;
}

export interface PairingInfo {
  pcId: string;
  ip: string;
  port: number;
  secret: string;
  pcName: string;
  endpoints: string[];
  endpointDetails: EndpointCandidate[];
  tunnelUrl: string | null;
  warpDetected: boolean;
  warpAdapterName: string | null;
}

export interface TunnelStatus {
  state: 'stopped' | 'starting' | 'running' | 'installing' | 'error';
  cloudflaredInstalled: boolean;
  cloudflaredPath: string | null;
  tunnelUrl: string | null;
  mode: 'quick' | 'named' | null;
  warpDetected: boolean;
  warpAdapterName: string | null;
  error?: string;
  downloadProgress?: number;
}

interface PairingStore {
  pcId?: string;
  secret?: string;
  tunnelToken?: string;
  namedHostname?: string;
}

let mainWindow: Electron.BrowserWindow | null = null;
let tray: Electron.Tray | null = null;
let httpServer: http.Server | null = null;
let uiServer: http.Server | null = null;
let uiPort: number | null = null;
let wss: WebSocketServer | null = null;
let bonjourInstance: Bonjour | null = null;
let expectedSecret: string | null = null;
let persistentPcId: string | null = null;
let pairingInfo: PairingInfo | null = null;
let networkWatchTimer: NodeJS.Timeout | null = null;

// Cloudflare tunnel state
let cloudflaredProcess: ChildProcess | null = null;
let activeTunnelUrl: string | null = null;
let activeTunnelMode: 'quick' | 'named' | null = null;
let tunnelState: TunnelStatus['state'] = 'stopped';
let tunnelError: string | undefined;
let tunnelDownloadProgress: number | undefined;
let cloudflaredCachedPath: string | null | undefined;
let warpStatusCache: { detected: boolean; adapterName: string | null; checkedAt: number } = {
  detected: false,
  adapterName: null,
  checkedAt: 0,
};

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

function getManagedCloudflaredPath(): string {
  return path.join(app.getPath('userData'), 'bin', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
}

function loadPairingStore(): PairingStore {
  try {
    const file = getPairingFilePath();
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (data && typeof data === 'object') {
        return data as PairingStore;
      }
    }
  } catch (err) {
    console.error('Failed to read saved pairing config:', err);
  }
  return {};
}

function savePairingStore(patch: Partial<PairingStore>) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const current = loadPairingStore();
    fs.writeFileSync(getPairingFilePath(), JSON.stringify({ ...current, ...patch }, null, 2));
  } catch (err) {
    console.error('Failed to persist pairing config:', err);
  }
}

function generateSecret(): string {
  return crypto.randomBytes(6).toString('hex');
}

function isTailscaleOrCgnat(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4) return false;
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

function detectNetworkSnapshot() {
  const interfaces = os.networkInterfaces();
  const lanCandidates: { name: string; address: string; score: number }[] = [];
  const vpnCandidates: { name: string; address: string; label: string }[] = [];
  const warpRegex = /(cloudflare.*warp|\bwarp\b)/i;
  const ignoreVirtualRegex = /(virtual|vmware|vbox|hyper-v|docker|wsl|vethernet|loopback|isatap|teredo)/i;
  const vpnRegex = /(tailscale|zerotier|wireguard|wg\d|openvpn|tun|tap|vpn)/i;
  const wifiEthRegex = /(wi-fi|wlan|wireless|ethernet|eth|en0|en1)/i;

  let warpDetected = false;
  let warpAdapterName: string | null = null;

  for (const name in interfaces) {
    const iface = interfaces[name];
    if (!iface) continue;

    if (warpRegex.test(name)) {
      const hasNonInternal = iface.some((a) => !a.internal);
      if (hasNonInternal) {
        warpDetected = true;
        warpAdapterName = name;
      }
    }

    for (const alias of iface) {
      if (alias.family !== 'IPv4' || alias.internal || alias.address === '127.0.0.1') {
        continue;
      }

      if (warpRegex.test(name) || alias.address === '172.16.0.2') {
        warpDetected = true;
        if (!warpAdapterName) warpAdapterName = name;
        continue;
      }

      if (vpnRegex.test(name) || isTailscaleOrCgnat(alias.address)) {
        vpnCandidates.push({
          name,
          address: alias.address,
          label: isTailscaleOrCgnat(alias.address) ? `Tailscale (${alias.address})` : `${name} (${alias.address})`,
        });
        continue;
      }

      if (ignoreVirtualRegex.test(name)) {
        continue;
      }

      let score = 0;
      if (wifiEthRegex.test(name)) score += 100;
      if (alias.address.startsWith('192.168.') || alias.address.startsWith('10.')) score += 50;
      if (alias.address.startsWith('172.')) score += 25;
      lanCandidates.push({ name, address: alias.address, score });
    }
  }

  lanCandidates.sort((a, b) => b.score - a.score);

  if (!warpDetected && warpStatusCache.detected) {
    warpDetected = true;
    warpAdapterName = warpStatusCache.adapterName;
  }

  const port = 8080;
  const endpointDetails: EndpointCandidate[] = [];
  const seen = new Set<string>();

  const pushCandidate = (url: string, kind: EndpointCandidate['kind'], label: string) => {
    if (!seen.has(url)) {
      seen.add(url);
      endpointDetails.push({ url, kind, label });
    }
  };

  for (const lan of lanCandidates) {
    pushCandidate(`ws://${lan.address}:${port}`, 'lan', `${lan.name} (${lan.address})`);
  }

  const rawHost = os.hostname().trim();
  const safeHost = rawHost.replace(/\.local$/i, '').replace(/\s+/g, '-');
  if (safeHost) {
    pushCandidate(`ws://${safeHost}.local:${port}`, 'mdns', `mDNS (${safeHost}.local)`);
  }

  for (const vpn of vpnCandidates) {
    pushCandidate(`ws://${vpn.address}:${port}`, 'vpn', vpn.label);
  }

  if (activeTunnelUrl) {
    pushCandidate(activeTunnelUrl, 'tunnel', 'Cloudflare Tunnel (wss)');
  }

  const primaryIp = lanCandidates[0]?.address || vpnCandidates[0]?.address || '127.0.0.1';

  return {
    primaryIp,
    port,
    endpoints: endpointDetails.map((e) => e.url),
    endpointDetails,
    warpDetected,
    warpAdapterName,
  };
}

function refreshWarpCliStatus(): Promise<void> {
  const now = Date.now();
  if (now - warpStatusCache.checkedAt < 10000) return Promise.resolve();
  return new Promise((resolve) => {
    execFile('warp-cli', ['status'], { timeout: 2000 }, (err, stdout) => {
      warpStatusCache.checkedAt = Date.now();
      if (!err && typeof stdout === 'string') {
        const connected = /status update:\s*connected/i.test(stdout) || /connected/i.test(stdout);
        const disconnected = /disconnected/i.test(stdout);
        if (connected && !disconnected) {
          warpStatusCache.detected = true;
          warpStatusCache.adapterName = warpStatusCache.adapterName || 'Cloudflare WARP';
        } else if (disconnected) {
          warpStatusCache.detected = false;
          warpStatusCache.adapterName = null;
        }
      }
      resolve();
    });
  });
}

function ensurePairingInfo(forceNewSecret = false): PairingInfo {
  const store = loadPairingStore();
  let dirty = false;

  let pcId = persistentPcId || store.pcId;
  if (!pcId || typeof pcId !== 'string') {
    pcId = crypto.randomUUID();
    dirty = true;
  }
  persistentPcId = pcId;

  let secret = forceNewSecret ? null : (expectedSecret || store.secret || null);
  if (!secret || secret.length < 6) {
    secret = generateSecret();
    dirty = true;
  }
  expectedSecret = secret;

  if (dirty) {
    savePairingStore({ pcId, secret });
  }

  const snap = detectNetworkSnapshot();
  pairingInfo = {
    pcId,
    ip: snap.primaryIp,
    port: snap.port,
    secret,
    pcName: os.hostname(),
    endpoints: snap.endpoints,
    endpointDetails: snap.endpointDetails,
    tunnelUrl: activeTunnelUrl,
    warpDetected: snap.warpDetected,
    warpAdapterName: snap.warpAdapterName,
  };
  return pairingInfo;
}

function findCloudflaredPath(forceRefresh = false): string | null {
  if (!forceRefresh && cloudflaredCachedPath !== undefined) {
    if (cloudflaredCachedPath && fs.existsSync(cloudflaredCachedPath)) {
      return cloudflaredCachedPath;
    }
  }

  const candidates = [
    getManagedCloudflaredPath(),
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    '/usr/local/bin/cloudflared',
    '/opt/homebrew/bin/cloudflared',
  ];

  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      cloudflaredCachedPath = c;
      return c;
    }
  }

  const pathEnv = process.env.PATH || '';
  const pathDirs = pathEnv.split(path.delimiter).filter(Boolean);
  const binName = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  for (const dir of pathDirs) {
    const full = path.join(dir, binName);
    if (fs.existsSync(full)) {
      cloudflaredCachedPath = full;
      return full;
    }
  }

  cloudflaredCachedPath = null;
  return null;
}

function getTunnelStatusPayload(): TunnelStatus {
  const cfPath = findCloudflaredPath();
  const snap = detectNetworkSnapshot();
  return {
    state: tunnelState,
    cloudflaredInstalled: Boolean(cfPath),
    cloudflaredPath: cfPath,
    tunnelUrl: activeTunnelUrl,
    mode: activeTunnelMode,
    warpDetected: snap.warpDetected,
    warpAdapterName: snap.warpAdapterName,
    error: tunnelError,
    downloadProgress: tunnelDownloadProgress,
  };
}

function broadcastPairingAndTunnel() {
  const info = ensurePairingInfo();
  const status = getTunnelStatusPayload();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pairing-info', info);
    mainWindow.webContents.send('tunnel-status', status);
  }
}

function downloadFileWithRedirects(url: string, destPath: string, onProgress: (pct: number) => void, redirects = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('Too many redirects while downloading cloudflared'));
      return;
    }
    const client = url.startsWith('http://') ? http : https;
    const req = client.get(
      url,
      { headers: { 'User-Agent': 'FreeDeck-PC-Server' } },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          downloadFileWithRedirects(res.headers.location, destPath, onProgress, redirects + 1)
            .then(resolve)
            .catch(reject);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`Download failed with HTTP ${res.statusCode}`));
          return;
        }

        const total = Number(res.headers['content-length'] || 0);
        let received = 0;
        const fileStream = fs.createWriteStream(destPath);

        res.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (total > 0) {
            onProgress(Math.min(99, Math.round((received / total) * 100)));
          }
        });

        res.pipe(fileStream);
        fileStream.on('finish', () => {
          fileStream.close(() => {
            onProgress(100);
            resolve();
          });
        });
        fileStream.on('error', (err) => {
          fileStream.close(() => reject(err));
        });
      }
    );
    req.on('error', reject);
  });
}

async function installCloudflaredBinary(): Promise<TunnelStatus> {
  if (tunnelState === 'installing') return getTunnelStatusPayload();

  const existing = findCloudflaredPath(true);
  if (existing) {
    return getTunnelStatusPayload();
  }

  if (process.platform !== 'win32') {
    tunnelState = 'error';
    tunnelError = 'Automatic download is currently supported on Windows; please install cloudflared manually.';
    broadcastPairingAndTunnel();
    return getTunnelStatusPayload();
  }

  const targetPath = getManagedCloudflaredPath();
  const tempPath = `${targetPath}.tmp`;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });

  tunnelState = 'installing';
  tunnelError = undefined;
  tunnelDownloadProgress = 0;
  broadcastPairingAndTunnel();

  try {
    const downloadUrl = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';
    let lastBroadcastPct = -1;
    await downloadFileWithRedirects(downloadUrl, tempPath, (pct) => {
      tunnelDownloadProgress = pct;
      if (pct !== lastBroadcastPct && (pct === 100 || pct - lastBroadcastPct >= 5)) {
        lastBroadcastPct = pct;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('tunnel-status', getTunnelStatusPayload());
        }
      }
    });
    fs.renameSync(tempPath, targetPath);
    cloudflaredCachedPath = targetPath;
    tunnelState = 'stopped';
    tunnelDownloadProgress = undefined;
    broadcastPairingAndTunnel();
    return getTunnelStatusPayload();
  } catch (err: any) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // ignore cleanup error
    }
    tunnelState = 'error';
    tunnelDownloadProgress = undefined;
    tunnelError = err?.message || 'Failed to download cloudflared';
    broadcastPairingAndTunnel();
    return getTunnelStatusPayload();
  }
}

function stopCloudflareTunnel(): TunnelStatus {
  if (cloudflaredProcess) {
    try {
      cloudflaredProcess.kill();
    } catch {
      // ignore
    }
    cloudflaredProcess = null;
  }
  activeTunnelUrl = null;
  activeTunnelMode = null;
  tunnelState = 'stopped';
  tunnelError = undefined;
  broadcastPairingAndTunnel();
  return getTunnelStatusPayload();
}

function normalizeWssUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (/^wss:\/\//i.test(trimmed)) return trimmed;
  if (/^https:\/\//i.test(trimmed)) return trimmed.replace(/^https:\/\//i, 'wss://');
  if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, 'ws://');
  return `wss://${trimmed}`;
}

async function startCloudflareTunnel(options?: { token?: string; namedHostname?: string }): Promise<TunnelStatus> {
  const cfPath = findCloudflaredPath(true);
  if (!cfPath) {
    tunnelState = 'error';
    tunnelError = 'cloudflared is not installed yet. Click Install cloudflared first.';
    broadcastPairingAndTunnel();
    return getTunnelStatusPayload();
  }

  stopCloudflareTunnel();

  const token = options?.token?.trim() || '';
  const namedHostname = options?.namedHostname?.trim() || '';
  if (token) {
    savePairingStore({ tunnelToken: token, namedHostname });
  }

  tunnelState = 'starting';
  tunnelError = undefined;
  activeTunnelMode = token ? 'named' : 'quick';
  activeTunnelUrl = token && namedHostname ? normalizeWssUrl(namedHostname) : null;
  broadcastPairingAndTunnel();

  const args = token
    ? ['tunnel', '--no-autoupdate', 'run', '--token', token]
    : ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:8080'];

  return new Promise((resolve) => {
    let resolved = false;
    const finishOnce = () => {
      if (!resolved) {
        resolved = true;
        resolve(getTunnelStatusPayload());
      }
    };

    const child = spawn(cfPath, args, { windowsHide: true });
    cloudflaredProcess = child;

    const timeoutId = setTimeout(() => {
      if (tunnelState === 'starting') {
        if (activeTunnelMode === 'named' && activeTunnelUrl) {
          tunnelState = 'running';
          broadcastPairingAndTunnel();
        } else {
          tunnelError = 'Timed out waiting for Cloudflare Tunnel URL.';
        }
        finishOnce();
      }
    }, 18000);

    const handleLog = (chunk: Buffer) => {
      const text = chunk.toString();
      if (activeTunnelMode === 'quick') {
        const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (match) {
          activeTunnelUrl = match[0].replace(/^https:\/\//i, 'wss://');
          tunnelState = 'running';
          tunnelError = undefined;
          clearTimeout(timeoutId);
          broadcastPairingAndTunnel();
          finishOnce();
        }
      } else {
        if (/Registered tunnel connection/i.test(text) || /Connection .* registered/i.test(text)) {
          tunnelState = 'running';
          tunnelError = undefined;
          clearTimeout(timeoutId);
          broadcastPairingAndTunnel();
          finishOnce();
        }
      }
    };

    child.stdout?.on('data', handleLog);
    child.stderr?.on('data', handleLog);

    child.on('error', (err) => {
      clearTimeout(timeoutId);
      if (cloudflaredProcess === child) {
        cloudflaredProcess = null;
      }
      activeTunnelUrl = null;
      tunnelState = 'error';
      tunnelError = err?.message || 'Failed to launch cloudflared';
      broadcastPairingAndTunnel();
      finishOnce();
    });

    child.on('exit', (code) => {
      clearTimeout(timeoutId);
      if (cloudflaredProcess === child) {
        cloudflaredProcess = null;
        activeTunnelUrl = null;
        if (tunnelState !== 'stopped') {
          tunnelState = code && code !== 0 ? 'error' : 'stopped';
          if (code && code !== 0 && !tunnelError) {
            tunnelError = `cloudflared exited with code ${code}`;
          }
          broadcastPairingAndTunnel();
        }
      }
      finishOnce();
    });
  });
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

function startNetworkWatcher() {
  if (networkWatchTimer) return;
  let lastSnapshotKey = '';
  networkWatchTimer = setInterval(async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    await refreshWarpCliStatus();
    const info = ensurePairingInfo();
    const key = JSON.stringify({
      endpoints: info.endpoints,
      warpDetected: info.warpDetected,
    });
    if (key !== lastSnapshotKey) {
      lastSnapshotKey = key;
      mainWindow.webContents.send('pairing-info', info);
      mainWindow.webContents.send('tunnel-status', getTunnelStatusPayload());
    }
  }, 8000);
}

function stopNetworkWatcher() {
  if (networkWatchTimer) {
    clearInterval(networkWatchTimer);
    networkWatchTimer = null;
  }
}

async function openMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    broadcastPairingAndTunnel();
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

  mainWindow.on('ready-to-show', async () => {
    mainWindow?.show();
    await refreshWarpCliStatus();
    broadcastPairingAndTunnel();
    startNetworkWatcher();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    broadcastPairingAndTunnel();
    mainWindow?.webContents.send('shortcuts-updated', currentShortcuts);
    mainWindow?.webContents.send('clients-changed', authenticatedClients.size);
  });

  mainWindow.on('closed', () => {
    stopNetworkWatcher();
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

// Sequential keyboard execution queue & Alt+Tab hold watchdog
let keyboardQueue: Promise<unknown> = Promise.resolve();
let altTabOwner: WebSocket | null = null;
let altTabWatchdog: NodeJS.Timeout | null = null;
const ALT_TAB_WATCHDOG_MS = 2500;

function getNutModule() {
  if (!nutModulePromise) {
    nutModulePromise = import('@nut-tree-fork/nut-js').then((mod) => {
      mod.keyboard.config.autoDelayMs = 40;
      return mod;
    });
  }
  return nutModulePromise;
}

function enqueueKeyboardTask<T>(task: () => Promise<T>): Promise<T> {
  const run = keyboardQueue.then(task, task);
  keyboardQueue = run.catch(() => {});
  return run;
}

function clearAltTabWatchdog() {
  if (altTabWatchdog) {
    clearTimeout(altTabWatchdog);
    altTabWatchdog = null;
  }
}

async function releaseAltIfHeld() {
  clearAltTabWatchdog();
  if (!altTabOwner) return;
  altTabOwner = null;
  const nut = await getNutModule();
  await nut.keyboard.releaseKey(nut.Key.LeftAlt);
}

function resetAltTabWatchdog(owner: WebSocket) {
  clearAltTabWatchdog();
  altTabWatchdog = setTimeout(() => {
    if (altTabOwner === owner) {
      console.warn('[AltTab] Watchdog expired — releasing LeftAlt safely.');
      void enqueueKeyboardTask(() => releaseAltIfHeld());
    }
  }, ALT_TAB_WATCHDOG_MS);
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
  return enqueueKeyboardTask(async () => {
    await releaseAltIfHeld();
    const nut = await getNutModule();
    const keys = parseKeysToNutKeys(keysStr, nut.Key);
    await nut.keyboard.type(...keys);
  });
}

async function pasteTextToPc(text: string) {
  return enqueueKeyboardTask(async () => {
    await releaseAltIfHeld();
    const previousText = clipboard.readText();
    clipboard.writeText(text);
    const nut = await getNutModule();
    await nut.keyboard.type(nut.Key.LeftControl, nut.Key.V);
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (clipboard.readText() === text) {
      clipboard.writeText(previousText);
    }
  });
}

ipcMain.handle('get-pairing-info', async () => {
  await refreshWarpCliStatus();
  return ensurePairingInfo();
});

ipcMain.handle('get-tunnel-config', () => {
  const store = loadPairingStore();
  return {
    tunnelToken: store.tunnelToken || '',
    namedHostname: store.namedHostname || '',
  };
});

ipcMain.handle('get-tunnel-status', async () => {
  await refreshWarpCliStatus();
  return getTunnelStatusPayload();
});

ipcMain.handle('install-cloudflared', async () => {
  return installCloudflaredBinary();
});

ipcMain.handle('start-tunnel', async (_event, options?: { token?: string; namedHostname?: string }) => {
  return startCloudflareTunnel(options);
});

ipcMain.handle('stop-tunnel', () => {
  return stopCloudflareTunnel();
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

ipcMain.on('set-uid', (_event, secret) => {
  expectedSecret = secret;
});

ipcMain.on('sync-shortcuts', (_event, list) => {
  if (Array.isArray(list)) {
    updateShortcuts(list, false);
  }
});

function setupTray() {
  tray = new Tray(resolveAssetPath('tray_icon.png'));

  const contextMenu = Menu.buildFromTemplate([
    { label: 'Open FreeDeck', click: () => { void openMainWindow(); } },
    {
      label: 'Quit',
      click: () => {
        app.isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setToolTip('FreeDeck PC Server');
  tray.setContextMenu(contextMenu);

  tray.on('click', () => {
    void openMainWindow();
  });
}

function setupMdns() {
  try {
    const info = ensurePairingInfo();
    bonjourInstance = new Bonjour();
    bonjourInstance.publish({
      name: `FreeDeck-${os.hostname()}`,
      type: 'freedeck',
      protocol: 'tcp',
      port: 8080,
      txt: {
        pcId: info.pcId,
        pcName: os.hostname(),
      },
    });
    console.log(`[FreeDeck] mDNS advertised _freedeck._tcp on port 8080 (pcId=${info.pcId})`);
  } catch (err) {
    console.warn('[FreeDeck] mDNS advertisement skipped:', err);
  }
}

function setupWebSocket() {
  httpServer = http.createServer((req, res) => {
    if (req.url === '/health') {
      const info = ensurePairingInfo();
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(
        JSON.stringify({
          ok: true,
          app: 'FreeDeck',
          pcId: info.pcId,
          pcName: info.pcName,
          port: 8080,
          endpoints: info.endpoints,
        })
      );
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
            const info = ensurePairingInfo();
            console.log(`[WebSocket] Client ${clientIp} authenticated securely!`);
            ws.send(
              JSON.stringify({
                type: 'AUTH_SUCCESS',
                pcName: info.pcName,
                pcId: info.pcId,
                endpoints: info.endpoints,
              })
            );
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
        } else if (cmd.type === 'ALT_TAB_START' || cmd.type === 'ALT_TAB_NEXT') {
          await enqueueKeyboardTask(async () => {
            const nut = await getNutModule();
            if (altTabOwner !== ws) {
              if (altTabOwner) await releaseAltIfHeld();
              await nut.keyboard.pressKey(nut.Key.LeftAlt);
              altTabOwner = ws;
            }
            await nut.keyboard.type(nut.Key.Tab);
            resetAltTabWatchdog(ws);
          });
        } else if (cmd.type === 'ALT_TAB_END') {
          await enqueueKeyboardTask(async () => {
            if (altTabOwner === ws) {
              await releaseAltIfHeld();
            }
          });
        } else if (cmd.type === 'TYPE_TEXT') {
          const text = typeof cmd.text === 'string' ? cmd.text : '';
          if (!text.trim()) {
            ws.send(JSON.stringify({ type: 'EXEC_RESULT', ok: false, id: cmd.id, command: 'Voice Text', error: 'Empty text' }));
            return;
          }
          try {
            await pasteTextToPc(text);
            ws.send(JSON.stringify({ type: 'EXEC_RESULT', ok: true, id: cmd.id, command: 'Sent voice text' }));
          } catch (pasteErr: any) {
            console.error('[WebSocket] Text paste failed:', pasteErr);
            ws.send(
              JSON.stringify({
                type: 'EXEC_RESULT',
                ok: false,
                id: cmd.id,
                command: 'Sent voice text',
                error: pasteErr?.message || 'Failed to paste text on PC',
              })
            );
          }
        } else if (cmd.type === 'KEY_PRESS') {
          console.log('[WebSocket] Executing shortcut:', cmd.keys, cmd.command);
          try {
            await executeKeyShortcut(cmd.keys);
            ws.send(
              JSON.stringify({
                type: 'EXEC_RESULT',
                ok: true,
                id: cmd.id,
                keys: cmd.keys,
                command: cmd.command,
              })
            );
          } catch (execErr: any) {
            console.error('[WebSocket] Shortcut execution failed:', execErr);
            ws.send(
              JSON.stringify({
                type: 'EXEC_RESULT',
                ok: false,
                id: cmd.id,
                keys: cmd.keys,
                command: cmd.command,
                error: execErr?.message || 'Failed to execute key shortcut',
              })
            );
          }
        }
      } catch (e) {
        console.error('Error parsing command', e);
      }
    });

    ws.on('close', () => {
      if (altTabOwner === ws) {
        void enqueueKeyboardTask(() => releaseAltIfHeld());
      }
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
    if (!isDev && app.isPackaged) {
      app.setLoginItemSettings({
        openAtLogin: true,
        path: app.getPath('exe'),
        args: ['--minimized'],
      });
    }
    try { setupTray(); } catch (e) { console.error('Tray setup failed', e); }
    setupWebSocket();
    setupMdns();
    // Start quietly in the background (system tray); open window only when --show is passed,
    // tray icon is clicked, or a second instance is launched.
    if (process.argv.includes('--show')) {
      await openMainWindow();
    }
  });

  app.on('will-quit', () => {
    stopNetworkWatcher();
    void enqueueKeyboardTask(() => releaseAltIfHeld());
    stopCloudflareTunnel();
    try {
      bonjourInstance?.unpublishAll(() => {
        bonjourInstance?.destroy();
      });
    } catch {
      // ignore
    }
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
