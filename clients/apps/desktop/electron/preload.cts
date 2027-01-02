import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

type Unsubscribe = () => void;

function subscribe<T>(channel: string, callback: (payload: T) => void): Unsubscribe {
  const listener = (_event: IpcRendererEvent, payload: T) => {
    callback(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld('sonusDesktop', {
  platform: process.platform,
  getDeviceInfo: () => ipcRenderer.invoke('sonus-device:get-info'),
  pickPlaylistImportFile: () => ipcRenderer.invoke('sonus-playlist:pick-import-file'),
  onDeepLink: (cb: (url: string) => void): Unsubscribe =>
    subscribe<string>('sonus-app:deep-link', cb),
  prefs: {
    get: () => ipcRenderer.invoke('sonus-prefs:get'),
    update: (patch: { minimizeToTrayOnClose?: boolean }) =>
      ipcRenderer.invoke('sonus-prefs:update', patch),
  },
  media: {
    updateState: (state: unknown) => ipcRenderer.send('sonus-media:update-state', state),
    onCommand: <T,>(cb: (command: T) => void): Unsubscribe =>
      subscribe<T>('sonus-media:command', cb),
  },
  offline: {
    downloadFile: (params: unknown) =>
      ipcRenderer.invoke('sonus-offline:download', params),
    cancelDownload: (trackId: string) =>
      ipcRenderer.invoke('sonus-offline:cancel', trackId),
    deleteFile: (trackId: string) =>
      ipcRenderer.invoke('sonus-offline:delete', trackId),
    getLocalUri: (trackId: string) =>
      ipcRenderer.invoke('sonus-offline:get-local-uri', trackId),
    getLocalCoverUri: (trackId: string) =>
      ipcRenderer.invoke('sonus-offline:get-local-cover-uri', trackId),
    getStorageUsage: () => ipcRenderer.invoke('sonus-offline:get-storage-usage'),
    saveMetadata: (snapshot: unknown) =>
      ipcRenderer.invoke('sonus-offline:save-metadata', snapshot),
    loadMetadata: () => ipcRenderer.invoke('sonus-offline:load-metadata'),
    clearAll: () => ipcRenderer.invoke('sonus-offline:clear-all'),
    onDownloadProgress: <T,>(cb: (info: T) => void): Unsubscribe =>
      subscribe('sonus-offline:download-progress', cb),
  },
});
