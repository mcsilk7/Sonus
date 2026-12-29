import type { ConnectDevice } from '@sonus/shared';

export interface MobileCastMediaPayload {
  url: string;
  title: string;
  artist: string;
  album?: string | null;
  coverUrl?: string | null;
  mimeType?: string | null;
  durationMs?: number;
  positionMs?: number;
  authToken?: string | null;
}

export interface MobileTvPlaybackUpdate {
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
}

export interface GoogleCastBridgeCallbacks {
  onDevicesUpdated: (devices: ConnectDevice[]) => void;
  onSessionConnected: (device: ConnectDevice) => void;
  onSessionDisconnected: () => void;
  onPlaybackUpdate: (update: MobileTvPlaybackUpdate) => void;
  onTrackEnded: () => void;
}

interface NativeCastDevice {
  deviceId?: string;
  friendlyName?: string;
  modelName?: string;
  ipAddress?: string;
}

interface NativeMediaStatus {
  playerState?: string;
  idleReason?: string;
  streamPosition?: number;
  mediaInfo?: {
    streamDuration?: number;
  };
  volume?: number;
  isMuted?: boolean;
}

interface NativeRemoteMediaClient {
  loadMedia(request: Record<string, unknown>): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  seek(options: { position: number }): Promise<void>;
  setStreamVolume(volume: number): Promise<void>;
  getStreamPosition(): Promise<number | null>;
  onMediaStatusUpdated(listener: (status: NativeMediaStatus | null) => void): {
    remove: () => void;
  };
}

interface NativeCastSession {
  client?: NativeRemoteMediaClient;
  getCastDevice?: () => Promise<NativeCastDevice | null>;
  setVolume?: (volume: number) => Promise<void>;
  setMute?: (muted: boolean) => Promise<void>;
}

interface NativeSessionManager {
  getCurrentCastSession(): Promise<NativeCastSession | null>;
  startSession?(deviceId: string): Promise<boolean>;
  endCurrentSession(stopCasting?: boolean): Promise<void>;
  onSessionStarted(listener: (session: NativeCastSession) => void): { remove: () => void };
  onSessionResumed?(listener: (session: NativeCastSession) => void): { remove: () => void };
  onSessionEnded(listener: (session: NativeCastSession, error?: string) => void): {
    remove: () => void;
  };
}

interface NativeDiscoveryManager {
  startDiscovery?(): Promise<void>;
  stopDiscovery?(): Promise<void>;
  getDevices?(): Promise<NativeCastDevice[]>;
  onDevicesUpdated?(listener: (devices: NativeCastDevice[]) => void): { remove: () => void };
}

interface GoogleCastModuleShape {
  CastContext?: {
    showCastDialog?: () => Promise<boolean>;
    getSessionManager?: () => NativeSessionManager;
    getDiscoveryManager?: () => NativeDiscoveryManager;
  };
  default?: {
    getSessionManager?: () => NativeSessionManager;
    getDiscoveryManager?: () => NativeDiscoveryManager;
    showCastDialog?: () => Promise<boolean>;
  };
}

function loadGoogleCastModule(): GoogleCastModuleShape | null {
  try {
    // Dynamic require keeps JS runtime safe in Expo Go / environments without native Google Cast linked
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-google-cast') as GoogleCastModuleShape;
    if (!mod || (!mod.CastContext && !mod.default)) {
      return null;
    }
    return mod;
  } catch {
    return null;
  }
}

function mapNativeCastDevice(raw: NativeCastDevice): ConnectDevice | null {
  const id = raw.deviceId?.trim();
  if (!id) {
    return null;
  }
  return {
    deviceId: `gcast:${id}`,
    deviceName: raw.friendlyName?.trim() || 'Chromecast',
    type: 'CHROMECAST',
    platform: 'chromecast',
    isOnline: true,
    isActive: false,
    lastSeenAt: Date.now(),
    host: raw.ipAddress,
    model: raw.modelName || 'Google Cast',
  };
}

/**
 * Integrates `react-native-google-cast` (DefaultMediaReceiver) for Chromecast / Android TV / Google TV.
 */
export class MobileGoogleCastBridge {
  private callbacks: GoogleCastBridgeCallbacks | null = null;
  private mod: GoogleCastModuleShape | null = null;
  private sessionManager: NativeSessionManager | null = null;
  private discoveryManager: NativeDiscoveryManager | null = null;
  private currentSession: NativeCastSession | null = null;
  private subscriptions: Array<{ remove: () => void }> = [];
  private mediaStatusSub: { remove: () => void } | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  private pendingMediaToLoad: MobileCastMediaPayload | null = null;
  private trackSessionNonce = 0;
  private endedNotifiedForNonce = -1;
  private lastKnownVolume = 0.85;
  private lastKnownDurationMs = 0;
  private lastKnownIsPlaying = false;
  private isManuallyStopping = false;

  isAvailable(): boolean {
    return loadGoogleCastModule() !== null;
  }

  start(callbacks: GoogleCastBridgeCallbacks): boolean {
    this.stop();
    this.callbacks = callbacks;
    this.mod = loadGoogleCastModule();
    if (!this.mod) {
      return false;
    }

    const ctx = this.mod.CastContext ?? this.mod.default;
    this.sessionManager = ctx?.getSessionManager?.() ?? null;
    this.discoveryManager = ctx?.getDiscoveryManager?.() ?? null;

    if (this.discoveryManager) {
      void this.discoveryManager.startDiscovery?.().catch(() => {});
      if (this.discoveryManager.onDevicesUpdated) {
        this.subscriptions.push(
          this.discoveryManager.onDevicesUpdated((rawDevices) => {
            const mapped = (rawDevices ?? [])
              .map(mapNativeCastDevice)
              .filter((d): d is ConnectDevice => d !== null);
            this.callbacks?.onDevicesUpdated(mapped);
          })
        );
      }
      void this.discoveryManager
        .getDevices?.()
        .then((rawDevices) => {
          const mapped = (rawDevices ?? [])
            .map(mapNativeCastDevice)
            .filter((d): d is ConnectDevice => d !== null);
          this.callbacks?.onDevicesUpdated(mapped);
        })
        .catch(() => {});
    }

    if (this.sessionManager) {
      const handleSessionActive = async (session: NativeCastSession) => {
        this.currentSession = session;
        this.isManuallyStopping = false;
        const nativeDev = await session.getCastDevice?.().catch(() => null);
        const mapped: ConnectDevice =
          (nativeDev && mapNativeCastDevice(nativeDev)) || {
            deviceId: 'gcast:active',
            deviceName: nativeDev?.friendlyName || 'Chromecast',
            type: 'CHROMECAST',
            platform: 'chromecast',
            isOnline: true,
            isActive: true,
            lastSeenAt: Date.now(),
            model: nativeDev?.modelName || 'Google Cast',
          };
        this.callbacks?.onSessionConnected(mapped);
        this.attachMediaListener(session);

        if (this.pendingMediaToLoad) {
          const media = this.pendingMediaToLoad;
          this.pendingMediaToLoad = null;
          await this.loadMediaOnSession(session, media).catch(() => {});
        }
      };

      this.subscriptions.push(
        this.sessionManager.onSessionStarted((session) => {
          void handleSessionActive(session);
        })
      );
      if (this.sessionManager.onSessionResumed) {
        this.subscriptions.push(
          this.sessionManager.onSessionResumed((session) => {
            void handleSessionActive(session);
          })
        );
      }
      this.subscriptions.push(
        this.sessionManager.onSessionEnded(() => {
          this.cleanupSessionRefs();
          this.callbacks?.onSessionDisconnected();
        })
      );

      // Attach if a Cast session is already running
      void this.sessionManager
        .getCurrentCastSession()
        .then((existing) => {
          if (existing) {
            void handleSessionActive(existing);
          }
        })
        .catch(() => {});
    }

    return true;
  }

  refreshDiscovery(): void {
    if (!this.discoveryManager) {
      return;
    }
    void this.discoveryManager.startDiscovery?.().catch(() => {});
    void this.discoveryManager
      .getDevices?.()
      .then((rawDevices) => {
        const mapped = (rawDevices ?? [])
          .map(mapNativeCastDevice)
          .filter((d): d is ConnectDevice => d !== null);
        this.callbacks?.onDevicesUpdated(mapped);
      })
      .catch(() => {});
  }

  async castToDevice(device: ConnectDevice, media: MobileCastMediaPayload): Promise<void> {
    if (!this.mod || !this.sessionManager) {
      throw new Error(
        'Google Cast wymaga natywnej kompilacji aplikacji (Android/iOS Prebuild).'
      );
    }

    this.isManuallyStopping = false;
    const existing = await this.sessionManager.getCurrentCastSession().catch(() => null);
    const nativeId = device.deviceId.startsWith('gcast:')
      ? device.deviceId.slice('gcast:'.length)
      : null;

    if (existing) {
      const existingDev = await existing.getCastDevice?.().catch(() => null);
      if (!nativeId || !existingDev?.deviceId || existingDev.deviceId === nativeId) {
        this.currentSession = existing;
        this.attachMediaListener(existing);
        await this.loadMediaOnSession(existing, media);
        return;
      }
      await this.sessionManager.endCurrentSession(true).catch(() => {});
    }

    // Queue media so it starts immediately as soon as the Cast session establishes
    this.pendingMediaToLoad = media;

    if (nativeId && this.sessionManager.startSession) {
      try {
        const started = await this.sessionManager.startSession(nativeId);
        if (started) {
          return;
        }
      } catch {
        // Fallback to native Cast device picker dialog
      }
    }

    const showDialog = this.mod.CastContext?.showCastDialog ?? this.mod.default?.showCastDialog;
    if (showDialog) {
      await showDialog();
      return;
    }

    throw new Error(`Nie udało się nawiązać sesji Google Cast z „${device.deviceName}”.`);
  }

  async loadNextTrack(media: MobileCastMediaPayload): Promise<void> {
    const session =
      this.currentSession ??
      (await this.sessionManager?.getCurrentCastSession().catch(() => null)) ??
      null;
    if (!session) {
      return;
    }
    this.currentSession = session;
    await this.loadMediaOnSession(session, media);
  }

  async pause(): Promise<void> {
    await this.currentSession?.client?.pause().catch(() => {});
    this.lastKnownIsPlaying = false;
  }

  async resume(): Promise<void> {
    await this.currentSession?.client?.play().catch(() => {});
    this.lastKnownIsPlaying = true;
  }

  async seek(positionMs: number): Promise<void> {
    const posSec = Math.max(0, positionMs / 1000);
    await this.currentSession?.client?.seek({ position: posSec }).catch(() => {});
  }

  async setVolume(volume: number): Promise<void> {
    const clamped = Math.max(0, Math.min(1, volume));
    this.lastKnownVolume = clamped;
    if (this.currentSession?.setVolume) {
      await this.currentSession.setVolume(clamped).catch(() => {});
    } else if (this.currentSession?.client?.setStreamVolume) {
      await this.currentSession.client.setStreamVolume(clamped).catch(() => {});
    }
  }

  async stopCasting(): Promise<void> {
    this.isManuallyStopping = true;
    this.pendingMediaToLoad = null;
    try {
      await this.sessionManager?.endCurrentSession(true);
    } catch {
      // Ignore stop errors
    }
    this.cleanupSessionRefs();
  }

  stop(): void {
    this.cleanupSessionRefs();
    for (const sub of this.subscriptions) {
      try {
        sub.remove();
      } catch {
        // Ignore
      }
    }
    this.subscriptions = [];
    void this.discoveryManager?.stopDiscovery?.().catch(() => {});
    this.sessionManager = null;
    this.discoveryManager = null;
    this.callbacks = null;
  }

  private async loadMediaOnSession(
    session: NativeCastSession,
    media: MobileCastMediaPayload
  ): Promise<void> {
    if (!session.client) {
      throw new Error('Brak klienta multimediów w sesji Google Cast.');
    }
    this.trackSessionNonce += 1;
    this.endedNotifiedForNonce = -1;
    this.lastKnownDurationMs = media.durationMs ?? 0;
    this.lastKnownIsPlaying = true;

    await session.client.loadMedia({
      autoplay: true,
      startTime: media.positionMs ? Math.max(0, media.positionMs / 1000) : 0,
      mediaInfo: {
        contentUrl: media.url,
        contentType: media.mimeType || 'audio/mpeg',
        streamType: 'buffered',
        streamDuration:
          media.durationMs && media.durationMs > 0 ? media.durationMs / 1000 : undefined,
        metadata: {
          type: 'musicTrack',
          title: media.title,
          artist: media.artist,
          albumTitle: media.album ?? undefined,
          images: media.coverUrl ? [{ url: media.coverUrl }] : [],
        },
      },
    });
  }

  private attachMediaListener(session: NativeCastSession): void {
    this.mediaStatusSub?.remove();
    this.mediaStatusSub = null;
    this.stopPollTimer();

    const client = session.client;
    if (!client) {
      return;
    }

    this.mediaStatusSub = client.onMediaStatusUpdated((status) => {
      if (!status || this.isManuallyStopping) {
        return;
      }
      const playerState = (status.playerState || '').toLowerCase();
      const idleReason = (status.idleReason || '').toLowerCase();
      const isPlaying = playerState === 'playing' || playerState === 'buffering';
      const positionMs =
        typeof status.streamPosition === 'number' && Number.isFinite(status.streamPosition)
          ? Math.max(0, Math.round(status.streamPosition * 1000))
          : 0;
      const durationMs =
        typeof status.mediaInfo?.streamDuration === 'number' &&
        status.mediaInfo.streamDuration > 0
          ? Math.round(status.mediaInfo.streamDuration * 1000)
          : this.lastKnownDurationMs;
      const volume =
        typeof status.volume === 'number'
          ? status.isMuted
            ? 0
            : status.volume
          : this.lastKnownVolume;

      this.lastKnownIsPlaying = isPlaying;
      this.lastKnownDurationMs = durationMs;
      this.lastKnownVolume = volume;

      this.callbacks?.onPlaybackUpdate({
        isPlaying,
        positionMs,
        durationMs,
        volume,
      });

      if (
        playerState === 'idle' &&
        idleReason === 'finished' &&
        this.endedNotifiedForNonce !== this.trackSessionNonce
      ) {
        this.endedNotifiedForNonce = this.trackSessionNonce;
        this.callbacks?.onTrackEnded();
      }
    });

    this.pollTimer = setInterval(() => {
      if (!this.currentSession?.client || !this.lastKnownIsPlaying || this.isManuallyStopping) {
        return;
      }
      void this.currentSession.client
        .getStreamPosition()
        .then((posSec) => {
          if (typeof posSec === 'number' && Number.isFinite(posSec) && posSec >= 0) {
            this.callbacks?.onPlaybackUpdate({
              isPlaying: this.lastKnownIsPlaying,
              positionMs: Math.round(posSec * 1000),
              durationMs: this.lastKnownDurationMs,
              volume: this.lastKnownVolume,
            });
          }
        })
        .catch(() => {});
    }, 1000);
  }

  private stopPollTimer(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private cleanupSessionRefs(): void {
    this.stopPollTimer();
    this.mediaStatusSub?.remove();
    this.mediaStatusSub = null;
    this.currentSession = null;
    this.lastKnownIsPlaying = false;
  }
}
