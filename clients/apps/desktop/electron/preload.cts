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
  connect: {
    getStatus: () => ipcRenderer.invoke('sonus-connect:get-status'),
    setDiscoverable: (enabled: boolean) =>
      ipcRenderer.invoke('sonus-connect:set-discoverable', enabled),
    setAccount: (userId: string | null) =>
      ipcRenderer.invoke('sonus-connect:set-account', userId),
    respondToPairRequest: (requestId: string, allow: boolean) =>
      ipcRenderer.invoke('sonus-connect:respond-pair', requestId, allow),
    disconnectController: () => ipcRenderer.invoke('sonus-connect:disconnect'),
    refreshDevices: () => ipcRenderer.invoke('sonus-connect:refresh-devices'),
    castPlay: (deviceId: string, media: unknown) =>
      ipcRenderer.invoke('sonus-connect:cast-play', deviceId, media),
    castPause: () => ipcRenderer.invoke('sonus-connect:cast-pause'),
    castResume: () => ipcRenderer.invoke('sonus-connect:cast-resume'),
    castSeek: (positionMs: number) =>
      ipcRenderer.invoke('sonus-connect:cast-seek', positionMs),
    castSetVolume: (volume: number) =>
      ipcRenderer.invoke('sonus-connect:cast-volume', volume),
    castStop: () => ipcRenderer.invoke('sonus-connect:cast-stop'),
    handoffToPhone: (payload: unknown) =>
      ipcRenderer.invoke('sonus-connect:handoff-to-phone', payload),
    reclaimFromPhone: () => ipcRenderer.invoke('sonus-connect:reclaim-from-phone'),
    sendPhoneCommand: (action: string, payload?: Record<string, unknown>) =>
      ipcRenderer.invoke('sonus-connect:phone-command', action, payload),
    sendStateUpdate: (state: unknown) => {
      ipcRenderer.send('sonus-connect:state-update', state);
    },
    onStatusChanged: <T,>(cb: (status: T) => void): Unsubscribe =>
      subscribe('sonus-connect:status-changed', cb),
    onPairRequest: <T,>(cb: (request: T) => void): Unsubscribe =>
      subscribe('sonus-connect:pair-request', cb),
    onCommand: <T,>(cb: (command: T) => void): Unsubscribe =>
      subscribe('sonus-connect:command', cb),
    onControllerStateUpdate: <T,>(cb: (payload: T) => void): Unsubscribe =>
      subscribe('sonus-connect:controller-state', cb),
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
