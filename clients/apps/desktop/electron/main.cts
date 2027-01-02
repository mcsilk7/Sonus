import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DesktopPrefsManager, type DesktopPreferences } from './desktopPrefs.cjs';
import {
  MprisManager,
  type DesktopMediaCommand,
  type DesktopMediaStatePayload,
} from './mprisManager.cjs';
import {
  OfflineStorageManager,
  type ElectronDownloadParams,
} from './offlineManager.cjs';
import { TrayManager } from './trayManager.cjs';
import {
  configureAppIdentityAndPaths,
  resolveAndMigrateOfflineDir,
} from './xdgPaths.cjs';

// Must run BEFORE app.whenReady(): sets Sonus identity, PipeWire/Wayland/MPRIS flags & XDG paths
const desktopPaths = configureAppIdentityAndPaths(app);

// Single-instance lock: forwards CLI playback flags (--toggle/--play/--pause/--next/--prev/--show)
// and `sonus://` deep links to the already running instance.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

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
let prefsManager: DesktopPrefsManager | null = null;
let mprisManager: MprisManager | null = null;
let trayManager: TrayManager | null = null;
let isQuitting = false;
let pendingDeepLinkUrl: string | null = null;

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function showAndFocusWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
  trayManager?.refreshMenu();
}

function toggleWindowVisibility(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
    mainWindow.hide();
    trayManager?.refreshMenu();
  } else {
    showAndFocusWindow();
  }
}

function dispatchMediaCommand(command: DesktopMediaCommand): void {
  sendToRenderer('sonus-media:command', command);
}

function extractDeepLinkFromArgv(argv: string[]): string | null {
  const match = argv.find((arg) => typeof arg === 'string' && arg.startsWith('sonus://'));
  return match ?? null;
}

function handleCliArguments(argv: string[]): void {
  const flags = new Set(argv.map((arg) => arg.trim().toLowerCase()));
  let handledMediaFlag = false;

  if (flags.has('--toggle')) {
    dispatchMediaCommand({ type: 'playpause' });
    handledMediaFlag = true;
  }
  if (flags.has('--play')) {
    dispatchMediaCommand({ type: 'play' });
    handledMediaFlag = true;
  }
  if (flags.has('--pause')) {
    dispatchMediaCommand({ type: 'pause' });
    handledMediaFlag = true;
  }
  if (flags.has('--next')) {
    dispatchMediaCommand({ type: 'next' });
    handledMediaFlag = true;
  }
  if (flags.has('--prev') || flags.has('--previous')) {
    dispatchMediaCommand({ type: 'previous' });
    handledMediaFlag = true;
  }

  const deepLink = extractDeepLinkFromArgv(argv);
  if (deepLink) {
    showAndFocusWindow();
    sendToRenderer('sonus-app:deep-link', deepLink);
    return;
  }

  if (flags.has('--show') || !handledMediaFlag) {
    showAndFocusWindow();
  }
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(__dirname, '../dist/icon.png'),
    path.join(__dirname, '../public/icon.png'),
    path.join(__dirname, '../build/icons/256x256.png'),
    path.join(__dirname, '../build/icon.png'),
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

  // Never allow dragging & dropping a local file to navigate the Electron app window away
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    const isDevReload = devServerUrl && targetUrl.startsWith(devServerUrl);
    if (!isDevReload) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingDeepLinkUrl) {
      sendToRenderer('sonus-app:deep-link', pendingDeepLinkUrl);
      pendingDeepLinkUrl = null;
    }
  });

  mainWindow.on('close', (event) => {
    const shouldMinimizeToTray = Boolean(prefsManager?.get().minimizeToTrayOnClose);
    if (!isQuitting && shouldMinimizeToTray && trayManager) {
      event.preventDefault();
      mainWindow?.hide();
      trayManager.refreshMenu();
    }
  });

  mainWindow.on('show', () => trayManager?.refreshMenu());
  mainWindow.on('hide', () => trayManager?.refreshMenu());
  mainWindow.on('minimize', () => trayManager?.refreshMenu());
  mainWindow.on('restore', () => trayManager?.refreshMenu());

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

const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
const IMPORT_ALLOWED_EXTS = new Set(['.csv', '.m3u', '.m3u8', '.json']);

function setupDeviceAndPrefsIpc(): void {
  ipcMain.handle('sonus-device:get-info', () => ({
    hostname: os.hostname(),
    platform: process.platform,
  }));

  ipcMain.handle('sonus-prefs:get', () => {
    return prefsManager?.get() ?? { minimizeToTrayOnClose: process.platform === 'linux' };
  });

  ipcMain.handle(
    'sonus-prefs:update',
    async (_event, patch: Partial<DesktopPreferences>) => {
      if (!prefsManager) {
        return { minimizeToTrayOnClose: process.platform === 'linux' };
      }
      return prefsManager.update(patch ?? {});
    }
  );

  ipcMain.on('sonus-media:update-state', (_event, state: DesktopMediaStatePayload) => {
    if (!state || typeof state !== 'object') {
      return;
    }
    mprisManager?.updateState(state);
    trayManager?.updateMediaState(state);
  });

  ipcMain.handle('sonus-playlist:pick-import-file', async () => {
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const options: Electron.OpenDialogOptions = {
      title: 'Wybierz plik playlisty',
      properties: ['openFile'],
      filters: [
        { name: 'Playlisty (CSV, M3U, M3U8, JSON)', extensions: ['csv', 'm3u', 'm3u8', 'json'] },
        { name: 'Wszystkie pliki', extensions: ['*'] },
      ],
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const filePath = result.filePaths[0];
    const name = path.basename(filePath);
    const ext = path.extname(name).toLowerCase();
    if (!IMPORT_ALLOWED_EXTS.has(ext)) {
      throw new Error('Nieobsługiwany format pliku. Wybierz plik .csv, .m3u, .m3u8 lub .json.');
    }

    const stat = await fs.promises.stat(filePath);
    if (stat.size === 0) {
      throw new Error('Wybrany plik jest pusty.');
    }
    if (stat.size > IMPORT_MAX_BYTES) {
      throw new Error('Plik przekracza maksymalny limit 5 MB.');
    }

    const buffer = await fs.promises.readFile(filePath);
    return {
      name,
      size: buffer.byteLength,
      bytes: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
    };
  });
}

function setupOfflineIpc(resolvedOfflineDir: string): void {
  offlineManager = new OfflineStorageManager(resolvedOfflineDir, true);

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

if (gotSingleInstanceLock) {
  app.on('second-instance', (_event, argv) => {
    handleCliArguments(argv);
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    if (mainWindow && !mainWindow.isDestroyed()) {
      showAndFocusWindow();
      sendToRenderer('sonus-app:deep-link', url);
    } else {
      pendingDeepLinkUrl = url;
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    mprisManager?.destroy();
    trayManager?.destroy();
  });

  app.whenReady().then(async () => {
    pendingDeepLinkUrl = extractDeepLinkFromArgv(process.argv);

    prefsManager = new DesktopPrefsManager(desktopPaths.configDir);
    await prefsManager.load();

    const resolvedOfflineDir = await resolveAndMigrateOfflineDir(
      desktopPaths.offlineDir,
      desktopPaths.legacyOfflineDirs
    );

    setupDeviceAndPrefsIpc();
    setupOfflineIpc(resolvedOfflineDir);

    if (offlineManager) {
      await offlineManager.initialize();
      protocol.handle('sonus-offline', (request) => {
        if (!offlineManager) {
          return new Response('Offline manager unavailable', { status: 503 });
        }
        return offlineManager.handleProtocolRequest(request);
      });
    }

    trayManager = new TrayManager({
      onToggleWindow: () => toggleWindowVisibility(),
      onMediaCommand: (cmd) => dispatchMediaCommand(cmd),
      onQuit: () => {
        isQuitting = true;
        app.quit();
      },
      isWindowVisible: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
    });
    trayManager.start();

    if (process.platform === 'linux') {
      mprisManager = new MprisManager(
        {
          onMediaCommand: (cmd) => dispatchMediaCommand(cmd),
          onRaise: () => showAndFocusWindow(),
          onQuit: () => {
            isQuitting = true;
            app.quit();
          },
        },
        offlineManager
      );
      mprisManager.start();
    }

    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      } else {
        showAndFocusWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit();
    } else if (process.platform !== 'darwin' && !prefsManager?.get().minimizeToTrayOnClose) {
      app.quit();
    }
  });
}
