import { pathToFileURL } from 'node:url';
import type MprisPlayer from '@jellybrick/mpris-service';
import type { OfflineStorageManager } from './offlineManager.cjs';

export type DesktopMediaCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'playpause' }
  | { type: 'stop' }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'seek_relative'; offsetMs: number }
  | { type: 'seek_absolute'; positionMs: number }
  | { type: 'set_volume'; volume: number };

export interface DesktopMediaStatePayload {
  trackId: string | null;
  title: string | null;
  artist: string | null;
  album: string | null;
  coverUrl: string | null;
  durationMs: number;
  positionMs: number;
  playbackStatus: 'Playing' | 'Paused' | 'Stopped';
  volume: number;
  canGoNext: boolean;
  canGoPrevious: boolean;
  canSeek: boolean;
}

export interface MprisCallbacks {
  onMediaCommand: (command: DesktopMediaCommand) => void;
  onRaise: () => void;
  onQuit: () => void;
}

const NO_TRACK_PATH = '/org/mpris/MediaPlayer2/TrackList/NoTrack';

function sanitizeObjectPathSegment(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '_');
  return cleaned.length > 0 ? cleaned : 'unknown';
}

function splitArtists(rawArtist: string | null): string[] {
  if (!rawArtist || !rawArtist.trim()) {
    return ['Nieznany wykonawca'];
  }
  const parts = rawArtist
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return parts.length > 0 ? parts : [rawArtist.trim()];
}

/**
 * Linux MPRIS2 integration (`org.mpris.MediaPlayer2.sonus`) using pure-JS `@jellybrick/mpris-service`.
 * Strictly guarded to `process.platform === 'linux'` and dynamically loaded so Windows/macOS
 * builds and headless environments without D-Bus remain completely unaffected.
 */
export class MprisManager {
  private player: MprisPlayer | null = null;
  private readonly callbacks: MprisCallbacks;
  private readonly offlineManager: OfflineStorageManager | null;

  private lastState: DesktopMediaStatePayload = {
    trackId: null,
    title: null,
    artist: null,
    album: null,
    coverUrl: null,
    durationMs: 0,
    positionMs: 0,
    playbackStatus: 'Stopped',
    volume: 0.85,
    canGoNext: false,
    canGoPrevious: false,
    canSeek: false,
  };
  private lastPositionSyncMs = Date.now();
  private lastTrackSignature = '';
  private artResolutionSeq = 0;

  constructor(callbacks: MprisCallbacks, offlineManager: OfflineStorageManager | null) {
    this.callbacks = callbacks;
    this.offlineManager = offlineManager;
  }

  start(): void {
    if (process.platform !== 'linux') {
      return;
    }
    if (this.player) {
      return;
    }
    // Skip gracefully when no D-Bus session bus is present (e.g. headless CI)
    if (!process.env.DBUS_SESSION_BUS_ADDRESS && !process.env.XDG_RUNTIME_DIR) {
      return;
    }

    try {
      // Dynamic require keeps Windows/macOS builds 100% isolated from Linux optional deps
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const rawMod: unknown = require('@jellybrick/mpris-service');
      const PlayerCtor = (
        typeof rawMod === 'function'
          ? rawMod
          : (rawMod as { default?: unknown } | null)?.default
      ) as typeof MprisPlayer | undefined;

      if (typeof PlayerCtor !== 'function') {
        return;
      }

      const player = new PlayerCtor({
        name: 'sonus',
        identity: 'Sonus',
        desktopEntry: 'sonus',
        supportedInterfaces: ['player'],
        supportedUriSchemes: ['https', 'http', 'file', 'sonus'],
        supportedMimeTypes: [
          'audio/mpeg',
          'audio/mp4',
          'audio/webm',
          'audio/ogg',
          'audio/flac',
          'audio/wav',
        ],
      });

      player.canQuit = true;
      player.canRaise = true;
      player.canControl = true;
      player.canPlay = true;
      player.canPause = true;
      player.canSeek = false;
      player.canGoNext = false;
      player.canGoPrevious = false;
      player.playbackStatus = 'Stopped';
      player.volume = this.lastState.volume;
      player.metadata = { 'mpris:trackid': NO_TRACK_PATH };

      player.getPosition = () => this.computeCurrentPositionUs();

      player.on('play', () => this.callbacks.onMediaCommand({ type: 'play' }));
      player.on('pause', () => this.callbacks.onMediaCommand({ type: 'pause' }));
      player.on('playpause', () => this.callbacks.onMediaCommand({ type: 'playpause' }));
      player.on('stop', () => this.callbacks.onMediaCommand({ type: 'stop' }));
      player.on('next', () => this.callbacks.onMediaCommand({ type: 'next' }));
      player.on('previous', () => this.callbacks.onMediaCommand({ type: 'previous' }));

      player.on('seek', (offsetUs: number) => {
        if (!Number.isFinite(offsetUs)) return;
        const offsetMs = Math.round(Number(offsetUs) / 1000);
        this.callbacks.onMediaCommand({ type: 'seek_relative', offsetMs });
      });

      player.on('position', (event: { trackId: string; position: number }) => {
        if (!event || !Number.isFinite(event.position)) return;
        const positionMs = Math.max(0, Math.round(Number(event.position) / 1000));
        this.lastState.positionMs = positionMs;
        this.lastPositionSyncMs = Date.now();
        this.callbacks.onMediaCommand({ type: 'seek_absolute', positionMs });
      });

      player.on('volume', (vol: number) => {
        if (!Number.isFinite(vol)) return;
        const clamped = Math.max(0, Math.min(1, Number(vol)));
        this.lastState.volume = clamped;
        this.callbacks.onMediaCommand({ type: 'set_volume', volume: clamped });
      });

      player.on('raise', () => this.callbacks.onRaise());
      player.on('quit', () => this.callbacks.onQuit());

      player.on('error', (err: Error) => {
        console.warn('[Sonus MPRIS2] D-Bus warning:', err?.message ?? err);
      });

      this.player = player;
    } catch (err) {
      console.warn('[Sonus MPRIS2] Wyłączono integrację MPRIS2:', err);
      this.player = null;
    }
  }

  updateState(next: DesktopMediaStatePayload): void {
    const prevPosUs = this.computeCurrentPositionUs();
    const prevTrackId = this.lastState.trackId;

    this.lastState = {
      ...next,
      durationMs: Math.max(0, Math.round(next.durationMs || 0)),
      positionMs: Math.max(0, Math.round(next.positionMs || 0)),
      volume: Math.max(0, Math.min(1, Number.isFinite(next.volume) ? next.volume : 0.85)),
    };
    this.lastPositionSyncMs = Date.now();

    const player = this.player;
    if (!player) {
      return;
    }

    try {
      if (player.playbackStatus !== this.lastState.playbackStatus) {
        player.playbackStatus = this.lastState.playbackStatus;
      }
      if (Math.abs((player.volume ?? 0) - this.lastState.volume) > 0.005) {
        player.volume = this.lastState.volume;
      }
      player.canGoNext = Boolean(this.lastState.canGoNext);
      player.canGoPrevious = Boolean(this.lastState.canGoPrevious);
      player.canSeek = Boolean(this.lastState.canSeek && this.lastState.trackId);

      // Emit MPRIS Seeked signal when position jumped significantly on the same track
      const nextPosUs = this.lastState.positionMs * 1000;
      if (
        prevTrackId &&
        prevTrackId === this.lastState.trackId &&
        Math.abs(nextPosUs - prevPosUs) > 2_000_000
      ) {
        player.seeked(nextPosUs);
      }

      const trackSig = `${this.lastState.trackId ?? ''}|${this.lastState.title ?? ''}|${this.lastState.artist ?? ''}|${this.lastState.album ?? ''}|${this.lastState.durationMs}|${this.lastState.coverUrl ?? ''}`;
      if (trackSig !== this.lastTrackSignature) {
        this.lastTrackSignature = trackSig;
        void this.publishMetadata(this.lastState);
      }
    } catch (err) {
      console.warn('[Sonus MPRIS2] Nie udało się zaktualizować stanu:', err);
    }
  }

  private async publishMetadata(state: DesktopMediaStatePayload): Promise<void> {
    const player = this.player;
    if (!player) return;

    const seq = ++this.artResolutionSeq;

    if (!state.trackId || !state.title) {
      try {
        player.metadata = { 'mpris:trackid': NO_TRACK_PATH };
      } catch {
        // Ignore transient bus error
      }
      return;
    }

    const artUrl = await this.resolveMprisArtUrl(state.trackId, state.coverUrl);
    if (seq !== this.artResolutionSeq || !this.player) {
      return;
    }

    try {
      const mprisTrackId = player.objectPath(
        `track/${sanitizeObjectPathSegment(state.trackId)}`
      );
      const metadata: Record<string, unknown> = {
        'mpris:trackid': mprisTrackId,
        'mpris:length': Math.max(0, Math.round(state.durationMs * 1000)),
        'xesam:title': state.title,
        'xesam:artist': splitArtists(state.artist),
        'xesam:album': state.album ?? '',
      };
      if (artUrl) {
        metadata['mpris:artUrl'] = artUrl;
      }
      player.metadata = metadata as typeof player.metadata;
    } catch (err) {
      console.warn('[Sonus MPRIS2] Błąd publikowania metadanych:', err);
    }
  }

  private async resolveMprisArtUrl(
    trackId: string,
    coverUrl: string | null
  ): Promise<string | null> {
    // External MPRIS2 clients (Waybar, Plasma, GNOME, Hyprlock) cannot fetch `sonus-offline://`,
    // so resolve offline cover files to real `file:///...` URLs when available.
    if (this.offlineManager) {
      try {
        const localFile = await this.offlineManager.getLocalCoverFilePath(trackId);
        if (localFile) {
          return pathToFileURL(localFile).href;
        }
      } catch {
        // Fallback to HTTPS coverUrl
      }
    }

    if (coverUrl && (coverUrl.startsWith('https://') || coverUrl.startsWith('http://') || coverUrl.startsWith('file://'))) {
      return coverUrl;
    }
    return null;
  }

  private computeCurrentPositionUs(): number {
    let posMs = this.lastState.positionMs;
    if (this.lastState.playbackStatus === 'Playing') {
      const elapsedMs = Math.max(0, Date.now() - this.lastPositionSyncMs);
      posMs += elapsedMs;
      if (this.lastState.durationMs > 0) {
        posMs = Math.min(posMs, this.lastState.durationMs);
      }
    }
    return Math.max(0, Math.round(posMs * 1000));
  }

  destroy(): void {
    const player = this.player;
    this.player = null;
    if (!player) return;
    try {
      const bus = (player as unknown as { _bus?: { disconnect?: () => void } })._bus;
      bus?.disconnect?.();
    } catch {
      // Ignore disconnect errors on shutdown
    }
  }
}
