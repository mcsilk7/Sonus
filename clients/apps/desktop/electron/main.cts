import { app, BrowserWindow, ipcMain, protocol, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  OfflineStorageManager,
  type ElectronDownloadParams,
} from './offlineManager.cjs';
import {
  LanDeviceAndCastManager,
  type CastAudioMedia,
  type NearbyLanDevice,
} from './tvCastManager.cjs';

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
let castManager: LanDeviceAndCastManager | null = null;
let offlineManager: OfflineStorageManager | null = null;

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

interface CastStatusPayload {
  devices: NearbyLanDevice[];
  activeDevice: NearbyLanDevice | null;
}

function buildCastStatus(): CastStatusPayload {
  const all = castManager ? castManager.getDevices() : [];
  const tvs = all.filter((d) => d.kind === 'chromecast' || d.kind === 'dlna');
  return {
    devices: tvs,
    activeDevice: castManager ? castManager.getActiveCastDevice() : null,
  };
}

function broadcastCastStatus(): void {
  sendToRenderer('sonus-cast:status-changed', buildCastStatus());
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

function setupCastIpc(): void {
  castManager = new LanDeviceAndCastManager(
    () => ({
      deviceName: os.hostname() || 'Sonus Desktop',
      host: '127.0.0.1',
      port: 0,
    }),
    () => {
      broadcastCastStatus();
    }
  );

  ipcMain.handle('sonus-cast:get-status', () => buildCastStatus());

  ipcMain.handle('sonus-cast:refresh-devices', () => {
    castManager?.refreshDiscovery();
    return buildCastStatus();
  });

  ipcMain.handle(
    'sonus-cast:play',
    async (_event, deviceId: string, media: CastAudioMedia) => {
      if (!castManager) {
        throw new Error('Cast manager niedostępny');
      }
      await castManager.castMediaToDevice(String(deviceId), media);
      return buildCastStatus();
    }
  );

  ipcMain.handle('sonus-cast:pause', async () => {
    await castManager?.pauseCast();
    return buildCastStatus();
  });

  ipcMain.handle('sonus-cast:resume', async () => {
    await castManager?.resumeCast();
    return buildCastStatus();
  });

  ipcMain.handle('sonus-cast:seek', async (_event, positionMs: number) => {
    await castManager?.seekCast(Number(positionMs));
    return buildCastStatus();
  });

  ipcMain.handle('sonus-cast:volume', async (_event, volume: number) => {
    await castManager?.setCastVolume(Number(volume));
    return buildCastStatus();
  });

  ipcMain.handle('sonus-cast:stop', async () => {
    await castManager?.stopCast();
    return buildCastStatus();
  });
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
  setupCastIpc();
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
  castManager?.startDiscovery();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  castManager?.stopDiscovery();
  castManager?.closeProxyServer();
  void castManager?.stopCast();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
