import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  onPairingInfo: (callback: (info: any) => void) => {
    const listener = (_event: any, value: any) => callback(value);
    ipcRenderer.on('pairing-info', listener);
    return () => ipcRenderer.removeListener('pairing-info', listener);
  },
  onTunnelStatus: (callback: (status: any) => void) => {
    const listener = (_event: any, value: any) => callback(value);
    ipcRenderer.on('tunnel-status', listener);
    return () => ipcRenderer.removeListener('tunnel-status', listener);
  },
  onShortcutsUpdated: (callback: (list: any[]) => void) => {
    const listener = (_event: any, value: any[]) => callback(value);
    ipcRenderer.on('shortcuts-updated', listener);
    return () => ipcRenderer.removeListener('shortcuts-updated', listener);
  },
  onClientsChanged: (callback: (count: number) => void) => {
    const listener = (_event: any, value: number) => callback(value);
    ipcRenderer.on('clients-changed', listener);
    return () => ipcRenderer.removeListener('clients-changed', listener);
  },
  getPairingInfo: () => ipcRenderer.invoke('get-pairing-info'),
  getTunnelStatus: () => ipcRenderer.invoke('get-tunnel-status'),
  getTunnelConfig: () => ipcRenderer.invoke('get-tunnel-config'),
  installCloudflared: () => ipcRenderer.invoke('install-cloudflared'),
  startTunnel: (options?: { token?: string; namedHostname?: string }) =>
    ipcRenderer.invoke('start-tunnel', options),
  stopTunnel: () => ipcRenderer.invoke('stop-tunnel'),
  regenerateSecret: () => ipcRenderer.invoke('regenerate-secret'),
  getShortcuts: () => ipcRenderer.invoke('get-shortcuts'),
  getClientCount: () => ipcRenderer.invoke('get-client-count'),
  consumePendingCloudSync: () => ipcRenderer.invoke('consume-pending-cloud-sync'),
  setUid: (uid: string) => ipcRenderer.send('set-uid', uid),
  syncShortcuts: (list: any[]) => ipcRenderer.send('sync-shortcuts', list),
});
