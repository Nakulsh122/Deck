import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  onPairingInfo: (callback: (info: any) => void) => {
    const listener = (_event: any, value: any) => callback(value);
    ipcRenderer.on('pairing-info', listener);
    return () => ipcRenderer.removeListener('pairing-info', listener);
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
  regenerateSecret: () => ipcRenderer.invoke('regenerate-secret'),
  getShortcuts: () => ipcRenderer.invoke('get-shortcuts'),
  getClientCount: () => ipcRenderer.invoke('get-client-count'),
  consumePendingCloudSync: () => ipcRenderer.invoke('consume-pending-cloud-sync'),
  setUid: (uid: string) => ipcRenderer.send('set-uid', uid),
  syncShortcuts: (list: any[]) => ipcRenderer.send('sync-shortcuts', list),
});
