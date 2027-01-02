import { type App } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface DesktopPathsConfig {
  configDir: string;
  offlineDir: string;
  legacyOfflineDirs: string[];
}

function dedupePaths(paths: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const p of paths) {
    const resolved = path.resolve(p);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      result.push(resolved);
    }
  }
  return result;
}

/**
 * Configures Electron app identity, Linux Wayland/Ozone flags, PipeWire/PulseAudio
 * metadata, Chromium MPRIS deduplication, and XDG Base Directory paths.
 *
 * MUST be called synchronously BEFORE `app.whenReady()`.
 */
export function configureAppIdentityAndPaths(app: App): DesktopPathsConfig {
  app.setName('Sonus');

  const initialUserData = app.getPath('userData');

  if (process.platform !== 'linux') {
    return {
      configDir: initialUserData,
      offlineDir: path.join(initialUserData, 'offline'),
      legacyOfflineDirs: [],
    };
  }

  // Desktop & audio mixer (PipeWire / PulseAudio / pavucontrol / wpctl) identity
  const linuxApp = app as App & { setDesktopName?: (desktopName: string) => void };
  if (typeof linuxApp.setDesktopName === 'function') {
    linuxApp.setDesktopName('sonus.desktop');
  }
  if (!process.env.CHROME_DESKTOP) {
    process.env.CHROME_DESKTOP = 'sonus.desktop';
  }
  app.commandLine.appendSwitch('class', 'sonus');

  if (!process.env.PULSE_PROP_application_name) {
    process.env.PULSE_PROP_application_name = 'Sonus';
  }
  if (!process.env.PULSE_PROP_application_icon_name) {
    process.env.PULSE_PROP_application_icon_name = 'sonus';
  }
  if (!process.env.PULSE_PROP_media_role) {
    process.env.PULSE_PROP_media_role = 'music';
  }

  // Native Wayland / Ozone detection with safe X11/XWayland fallback
  const hasExplicitOzoneFlag = process.argv.some(
    (arg) => arg.startsWith('--ozone-platform') || arg.startsWith('--ozone-platform-hint')
  );
  const isWaylandSession =
    (process.env.XDG_SESSION_TYPE || '').toLowerCase() === 'wayland' ||
    Boolean(process.env.WAYLAND_DISPLAY);

  if (!hasExplicitOzoneFlag && !process.env.ELECTRON_OZONE_PLATFORM_HINT) {
    app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  }
  if (isWaylandSession) {
    app.commandLine.appendSwitch(
      'enable-features',
      'WaylandWindowDecorations,UseOzonePlatform'
    );
  }

  // Disable Chromium's built-in MPRIS2 registration so `playerctl -l` sees ONLY
  // our own `org.mpris.MediaPlayer2.sonus` player and never a duplicate `chromium.instance*`.
  app.commandLine.appendSwitch(
    'disable-features',
    'HardwareMediaKeyHandling,MediaSessionService'
  );

  // XDG Base Directory paths
  const home = os.homedir();
  const xdgConfigHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(home, '.config');
  const xdgDataHome = process.env.XDG_DATA_HOME?.trim() || path.join(home, '.local', 'share');

  const configDir = path.join(xdgConfigHome, 'sonus');
  const offlineDir = path.join(xdgDataHome, 'sonus', 'offline');

  app.setPath('userData', configDir);

  const legacyOfflineDirs = dedupePaths([
    path.join(initialUserData, 'offline'),
    path.join(xdgConfigHome, 'Sonus', 'offline'),
    path.join(xdgConfigHome, '@sonus', 'desktop', 'offline'),
    path.join(configDir, 'offline'),
  ]).filter((candidate) => candidate !== path.resolve(offlineDir));

  return {
    configDir,
    offlineDir,
    legacyOfflineDirs,
  };
}

async function hasOfflineContent(dir: string): Promise<boolean> {
  try {
    const metaStat = await fs.promises.stat(path.join(dir, 'metadata.json')).catch(() => null);
    if (metaStat && metaStat.isFile()) {
      return true;
    }
    const audioEntries = await fs.promises.readdir(path.join(dir, 'audio')).catch(() => [] as string[]);
    return audioEntries.some((name) => !name.endsWith('.part'));
  } catch {
    return false;
  }
}

/**
 * Ensures the XDG offline directory exists and safely migrates any previously
 * downloaded tracks from legacy `<userData>/offline` locations on Linux.
 * Falls back to the legacy directory if migration cannot be performed (zero data loss).
 */
export async function resolveAndMigrateOfflineDir(
  targetOfflineDir: string,
  legacyOfflineDirs: string[]
): Promise<string> {
  if (await hasOfflineContent(targetOfflineDir)) {
    return targetOfflineDir;
  }

  for (const legacyDir of legacyOfflineDirs) {
    if (!(await hasOfflineContent(legacyDir))) {
      continue;
    }

    try {
      await fs.promises.mkdir(path.dirname(targetOfflineDir), { recursive: true });
      const targetExists = await fs.promises.stat(targetOfflineDir).then(() => true).catch(() => false);
      if (targetExists) {
        // Target directory exists but is empty; copy contents cleanly
        await fs.promises.cp(legacyDir, targetOfflineDir, { recursive: true, force: false });
      } else {
        try {
          await fs.promises.rename(legacyDir, targetOfflineDir);
        } catch (renameErr) {
          const code = (renameErr as NodeJS.ErrnoException)?.code;
          if (code === 'EXDEV' || code === 'EPERM' || code === 'EACCES') {
            await fs.promises.cp(legacyDir, targetOfflineDir, { recursive: true, force: false });
          } else {
            throw renameErr;
          }
        }
      }
      return targetOfflineDir;
    } catch (err) {
      console.warn(
        `[Sonus] Nie udało się zmigrować plików offline z ${legacyDir} do ${targetOfflineDir}; używam poprzedniej lokalizacji:`,
        err
      );
      return legacyDir;
    }
  }

  return targetOfflineDir;
}
