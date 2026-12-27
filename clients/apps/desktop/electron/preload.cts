import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('sonusDesktop', {
  platform: process.platform,
});
