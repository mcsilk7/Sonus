import { app, BrowserWindow, ipcMain, protocol, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  SonusConnectServer,
  type ConnectReceiverStatus,
  type RemotePlaybackState,
} from './connectServer.cjs';
import {
  OfflineStorageManager,
  type ElectronDownloadParams,
} from './offlineManager.cjs';
import {
  LanDeviceAndCastManager,
  type CastAudioMedia,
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
let connectServer: SonusConnectServer | null = null;
let castManager: LanDeviceAndCastManager | null = null;
let offlineManager: OfflineStorageManager | null = null;

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function buildCombinedStatus(): ConnectReceiverStatus | null {
  if (!connectServer) {
    return null;
  }
  const base = connectServer.getStatus();
  return {
    ...base,
    nearbyDevices: castManager ? castManager.getDevices() : [],
    activeCastDevice: castManager ? castManager.getActiveCastDevice() : null,
  } as ConnectReceiverStatus;
}

function broadcastStatus(): void {
  const combined = buildCombinedStatus();
  if (combined) {
    sendToRenderer('sonus-connect:status-changed', combined);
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

function setupConnectIpc(): void {
  connectServer = new SonusConnectServer({
    onStatusChanged: () => {
      broadcastStatus();
    },
    onPairRequest: (request) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) {
          mainWindow.restore();
        }
        mainWindow.show();
        mainWindow.focus();
      }
      sendToRenderer('sonus-connect:pair-request', request);
    },
    onCommand: (command) => {
      sendToRenderer('sonus-connect:command', command);
    },
    onControllerStateUpdate: (payload) => {
      sendToRenderer('sonus-connect:controller-state', payload);
    },
  });

  castManager = new LanDeviceAndCastManager(
    () => {
      const s = connectServer?.getStatus();
      return {
        deviceName: s?.deviceName ?? 'Sonus Desktop',
        host: s?.host ?? '127.0.0.1',
        port: s?.port ?? 47890,
      };
    },
    () => {
      broadcastStatus();
    }
  );

  ipcMain.handle('sonus-connect:get-status', () => buildCombinedStatus());

  ipcMain.handle('sonus-connect:set-discoverable', async (_event, enabled: boolean) => {
    if (!connectServer) {
      return null;
    }
    await connectServer.setDiscoverable(Boolean(enabled));
    return buildCombinedStatus();
  });

  ipcMain.handle('sonus-connect:set-account', (_event, userId: string | null) => {
    if (!connectServer) {
      return null;
    }
    connectServer.setAccount(userId);
    return buildCombinedStatus();
  });

  ipcMain.handle(
    'sonus-connect:respond-pair',
    (_event, requestId: string, allow: boolean) => {
      if (!connectServer) {
        return null;
      }
      connectServer.respondToPairRequest(String(requestId), Boolean(allow));
      return buildCombinedStatus();
    }
  );

  ipcMain.handle('sonus-connect:disconnect', () => {
    if (!connectServer) {
      return null;
    }
    connectServer.disconnectController();
    return buildCombinedStatus();
  });

  ipcMain.handle('sonus-connect:refresh-devices', () => {
    castManager?.refreshDiscovery();
    return buildCombinedStatus();
  });

  ipcMain.handle(
    'sonus-connect:cast-play',
    async (_event, deviceId: string, media: CastAudioMedia) => {
      if (!castManager) {
        throw new Error('Cast manager niedostępny');
      }
      await castManager.castMediaToDevice(String(deviceId), media);
      return buildCombinedStatus();
    }
  );

  ipcMain.handle('sonus-connect:cast-pause', async () => {
    await castManager?.pauseCast();
    return buildCombinedStatus();
  });

  ipcMain.handle('sonus-connect:cast-resume', async () => {
    await castManager?.resumeCast();
    return buildCombinedStatus();
  });

  ipcMain.handle('sonus-connect:cast-seek', async (_event, positionMs: number) => {
    await castManager?.seekCast(Number(positionMs));
    return buildCombinedStatus();
  });

  ipcMain.handle('sonus-connect:cast-volume', async (_event, volume: number) => {
    await castManager?.setCastVolume(Number(volume));
    return buildCombinedStatus();
  });

  ipcMain.handle('sonus-connect:cast-stop', async () => {
    await castManager?.stopCast();
    return buildCombinedStatus();
  });

  ipcMain.handle(
    'sonus-connect:handoff-to-phone',
    (
      _event,
      payload: {
        track: unknown;
        queue: unknown[];
        currentIndex: number;
        positionMs: number;
        autoPlay: boolean;
      }
    ) => {
      return connectServer?.handoffToController(payload) ?? false;
    }
  );

  ipcMain.handle('sonus-connect:reclaim-from-phone', () => {
    return connectServer?.reclaimToDesktop() ?? false;
  });

  ipcMain.handle(
    'sonus-connect:phone-command',
    (_event, action: string, payload?: Record<string, unknown>) => {
      return (
        connectServer?.sendControllerCommand(
          action as Parameters<SonusConnectServer['sendControllerCommand']>[0],
          payload
        ) ?? false
      );
    }
  );

  ipcMain.on('sonus-connect:state-update', (_event, state: RemotePlaybackState) => {
    if (connectServer && state) {
      connectServer.broadcastStateUpdate(state);
    }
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
  setupConnectIpc();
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

  if (connectServer) {
    try {
      await connectServer.start();
    } catch (err) {
      console.error('[Sonus Connect] Failed to start receiver:', err);
    }
  }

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
  if (connectServer) {
    void connectServer.stop();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
