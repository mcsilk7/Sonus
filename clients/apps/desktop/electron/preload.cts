import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import os from 'node:os';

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
  hostname: os.hostname(),
  cast: {
    getStatus: () => ipcRenderer.invoke('sonus-cast:get-status'),
    refreshDevices: () => ipcRenderer.invoke('sonus-cast:refresh-devices'),
    play: (deviceId: string, media: unknown) =>
      ipcRenderer.invoke('sonus-cast:play', deviceId, media),
    pause: () => ipcRenderer.invoke('sonus-cast:pause'),
    resume: () => ipcRenderer.invoke('sonus-cast:resume'),
    seek: (positionMs: number) => ipcRenderer.invoke('sonus-cast:seek', positionMs),
    setVolume: (volume: number) => ipcRenderer.invoke('sonus-cast:volume', volume),
    stop: () => ipcRenderer.invoke('sonus-cast:stop'),
    onStatusChanged: <T,>(cb: (status: T) => void): Unsubscribe =>
      subscribe('sonus-cast:status-changed', cb),
    onTrackEnded: (cb: () => void): Unsubscribe =>
      subscribe('sonus-cast:track-ended', () => cb()),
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
