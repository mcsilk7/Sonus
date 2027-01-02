import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { DesktopMediaCommand, DesktopMediaStatePayload } from './mprisManager.cjs';

export interface TrayCallbacks {
  onToggleWindow: () => void;
  onMediaCommand: (command: DesktopMediaCommand) => void;
  onQuit: () => void;
  isWindowVisible: () => boolean;
}

function truncateLabel(text: string, maxLen = 44): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

/**
 * Cross-platform Electron System Tray with Linux-friendly 22x22/32x32 icons
 * and live playback status menu (works with StatusNotifier / AppIndicator / Windows / macOS).
 */
export class TrayManager {
  private tray: Tray | null = null;
  private readonly callbacks: TrayCallbacks;
  private mediaState: DesktopMediaStatePayload | null = null;

  constructor(callbacks: TrayCallbacks) {
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.tray) {
      return;
    }

    const iconPath = this.resolveTrayIconPath();
    if (!iconPath) {
      return;
    }

    try {
      let icon = nativeImage.createFromPath(iconPath);
      if (process.platform === 'linux') {
        icon = icon.resize({ width: 22, height: 22, quality: 'best' });
      }
      const tray = new Tray(icon);
      tray.setToolTip('Sonus');
      tray.on('click', () => {
        this.callbacks.onToggleWindow();
      });
      this.tray = tray;
      this.rebuildMenu();
    } catch (err) {
      console.warn('[Sonus Tray] Nie udało się utworzyć ikony w zasobniku:', err);
      this.tray = null;
    }
  }

  updateMediaState(state: DesktopMediaStatePayload): void {
    const prevTitle = this.mediaState?.title ?? null;
    const prevArtist = this.mediaState?.artist ?? null;
    const prevStatus = this.mediaState?.playbackStatus ?? 'Stopped';
    const prevNext = this.mediaState?.canGoNext ?? false;
    const prevPrev = this.mediaState?.canGoPrevious ?? false;

    this.mediaState = state;

    if (
      prevTitle !== state.title ||
      prevArtist !== state.artist ||
      prevStatus !== state.playbackStatus ||
      prevNext !== state.canGoNext ||
      prevPrev !== state.canGoPrevious
    ) {
      this.rebuildMenu();
    }
  }

  refreshMenu(): void {
    this.rebuildMenu();
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }

  private rebuildMenu(): void {
    if (!this.tray) {
      return;
    }

    const isPlaying = this.mediaState?.playbackStatus === 'Playing';
    const hasTrack = Boolean(this.mediaState?.title);
    const headerText = hasTrack
      ? truncateLabel(
          this.mediaState?.artist
            ? `♫ ${this.mediaState.title} — ${this.mediaState.artist}`
            : `♫ ${this.mediaState?.title ?? ''}`
        )
      : 'Sonus — nic nie gra';

    const windowVisible = this.callbacks.isWindowVisible();

    const template: MenuItemConstructorOptions[] = [
      {
        label: headerText,
        enabled: false,
      },
      { type: 'separator' },
      {
        label: windowVisible ? 'Ukryj Sonus' : 'Pokaż Sonus',
        click: () => this.callbacks.onToggleWindow(),
      },
      { type: 'separator' },
      {
        label: isPlaying ? 'Pauza' : 'Odtwarzaj',
        enabled: hasTrack,
        click: () => this.callbacks.onMediaCommand({ type: 'playpause' }),
      },
      {
        label: 'Następny utwór',
        enabled: Boolean(this.mediaState?.canGoNext),
        click: () => this.callbacks.onMediaCommand({ type: 'next' }),
      },
      {
        label: 'Poprzedni utwór',
        enabled: Boolean(this.mediaState?.canGoPrevious),
        click: () => this.callbacks.onMediaCommand({ type: 'previous' }),
      },
      { type: 'separator' },
      {
        label: 'Wyjdź',
        click: () => this.callbacks.onQuit(),
      },
    ];

    this.tray.setToolTip(
      hasTrack
        ? `Sonus — ${this.mediaState?.title}${this.mediaState?.artist ? ` (${this.mediaState.artist})` : ''}`
        : 'Sonus'
    );
    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  private resolveTrayIconPath(): string | undefined {
    const preferredName = process.platform === 'linux' ? 'tray-22.png' : 'tray-32.png';
    const candidates = [
      path.join(__dirname, '../dist/tray', preferredName),
      path.join(__dirname, '../public/tray', preferredName),
      path.join(__dirname, '../dist/tray/tray-32.png'),
      path.join(__dirname, '../public/tray/tray-32.png'),
      path.join(__dirname, '../dist/icon.png'),
      path.join(__dirname, '../public/icon.png'),
      path.join(__dirname, '../build/icon.png'),
    ];
    return candidates.find((p) => fs.existsSync(p));
  }
}
