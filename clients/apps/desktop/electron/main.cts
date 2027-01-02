import { app, BrowserWindow, ipcMain, protocol, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  OfflineStorageManager,
  type ElectronDownloadParams,
} from './offlineManager.cjs';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'sonus-offline',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let offlineManager: OfflineStorageManager | null = null;

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(__dirname, '../dist/icon.png'),
    path.join(__dirname, '../public/icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#14131A',
    icon: resolveAppIconPath(),
    title: 'Sonus',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function setupDeviceIpc(): void {
  ipcMain.handle('sonus-device:get-info', () => ({
    hostname: os.hostname(),
    platform: process.platform,
  }));
}

function setupOfflineIpc(): void {
  offlineManager = new OfflineStorageManager(app.getPath('userData'));

  ipcMain.handle(
    'sonus-offline:download',
    async (_event, params: ElectronDownloadParams) => {
      if (!offlineManager) {
        throw new Error('Offline manager niedostępny');
      }
      return offlineManager.downloadFile(params, (progress) => {
        sendToRenderer('sonus-offline:download-progress', progress);
      });
    }
  );

  ipcMain.handle('sonus-offline:cancel', async (_event, trackId: string) => {
    await offlineManager?.cancelDownload(String(trackId));
  });

  ipcMain.handle('sonus-offline:delete', async (_event, trackId: string) => {
    await offlineManager?.deleteFile(String(trackId));
  });

  ipcMain.handle('sonus-offline:get-local-uri', async (_event, trackId: string) => {
    return (await offlineManager?.getLocalUri(String(trackId))) ?? null;
  });

  ipcMain.handle('sonus-offline:get-local-cover-uri', async (_event, trackId: string) => {
    return (await offlineManager?.getLocalCoverUri(String(trackId))) ?? null;
  });

  ipcMain.handle('sonus-offline:get-storage-usage', async () => {
    return (
      (await offlineManager?.getStorageUsage()) ?? {
        totalBytes: 0,
        audioBytes: 0,
        coverBytes: 0,
        trackCount: 0,
      }
    );
  });

  ipcMain.handle('sonus-offline:save-metadata', async (_event, snapshot: unknown) => {
    await offlineManager?.saveMetadata(snapshot);
  });

  ipcMain.handle('sonus-offline:load-metadata', async () => {
    return (await offlineManager?.loadMetadata()) ?? null;
  });

  ipcMain.handle('sonus-offline:clear-all', async () => {
    await offlineManager?.clearAll();
  });
}

app.whenReady().then(async () => {
  setupDeviceIpc();
  setupOfflineIpc();

  if (offlineManager) {
    await offlineManager.initialize();
    protocol.handle('sonus-offline', (request) => {
      if (!offlineManager) {
        return new Response('Offline manager unavailable', { status: 503 });
      }
      return offlineManager.handleProtocolRequest(request);
    });
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
