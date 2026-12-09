import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  onPairingInfo: (callback: (info: any) => void) => ipcRenderer.on('pairing-info', (_event, value) => callback(value)),
  getPairingInfo: () => ipcRenderer.invoke('get-pairing-info'),
  setUid: (uid: string) => ipcRenderer.send('set-uid', uid),
  syncShortcuts: (list: any[]) => ipcRenderer.send('sync-shortcuts', list)
})
