import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createConnectStore,
  StompConnectClient,
  type ConnectCommandAction,
  type ConnectCommandMessage,
  type ConnectDevice,
  type ConnectState,
  type PlaybackStateSnapshot,
  type RepeatMode,
  type Track,
} from '@sonus/shared';
import { useStore } from 'zustand';
import {
  requestImmediateAudioSeek,
  scheduleSeekAfterTrackLoad,
} from '../lib/audioBridge';
import { apiClient, playerStore, useOfflineStore, usePlayerStore } from '../lib/sonus';
import type { DesktopCastDeviceRaw, DesktopCastStatusPayload } from '../vite-env';

const DEVICE_ID_KEY = 'sonus.desktop.connect.deviceId';
const TRUSTED_DEVICES_KEY = 'sonus.desktop.connect.trustedDevices';

export const desktopConnectStore = createConnectStore();

export function useDesktopConnectStore<T>(selector: (state: ConnectState) => T): T {
  return useStore(desktopConnectStore, selector);
}

function getOrCreateDesktopDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.trim().length > 0) {
      return existing.trim();
    }
    const generated = `desktop-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    window.localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `desktop-${Date.now().toString(36)}`;
  }
}

function loadTrustedDeviceIds(): string[] {
  try {
    const raw = window.localStorage.getItem(TRUSTED_DEVICES_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveTrustedDeviceIds(ids: string[]): void {
  try {
    window.localStorage.setItem(TRUSTED_DEVICES_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage errors
  }
}

function getDesktopDeviceName(): string {
  const host = window.sonusDesktop?.hostname?.trim();
  if (host) {
    return `${host} · Komputer`;
  }
  return 'Komputer';
}

function mapRawCastDevice(raw: DesktopCastDeviceRaw): ConnectDevice {
  return {
    deviceId: raw.id,
    deviceName: raw.name,
    type: raw.kind === 'chromecast' ? 'CHROMECAST' : 'DLNA',
    platform: raw.kind,
    isOnline: true,
    isActive: false,
    lastSeenAt: Date.now(),
    host: raw.host,
    port: raw.port,
    model: raw.model,
    location: raw.location,
  };
}

function buildLocalPlaybackSnapshot(isActive: boolean): Omit<PlaybackStateSnapshot, 'deviceId'> {
  const s = playerStore.getState();
  return {
    isActive,
    isPlaying: s.isPlaying,
    currentTrack: s.currentTrack,
    positionMs: Math.round(s.positionMs),
    durationMs: Math.round(s.durationMs || s.currentTrack?.durationMs || 0),
    volume: s.isMuted ? 0 : s.volume,
    queue: s.queue,
    currentIndex: s.currentIndex,
    repeatMode: s.repeatMode,
    shuffle: s.shuffle,
    autoplayEnabled: s.autoplayEnabled,
    updatedAt: Date.now(),
  };
}

export interface SonusConnectController {
  devices: ConnectDevice[];
  activeDevice: ConnectDevice | null;
  activeCastDevice: ConnectDevice | null;
  isRemoteMode: boolean;
  isConnected: boolean;
  remotePlaybackState: PlaybackStateSnapshot | null;
  selectDevice: (device: ConnectDevice) => Promise<void>;
  refreshDevices: () => Promise<void>;
  sendRemoteCommand: (
    action: ConnectCommandAction,
    payload?: Record<string, unknown>
  ) => Promise<void>;
  stopCasting: () => Promise<void>;
  reclaimToThisDevice: () => Promise<void>;
}

export function useSonusConnect(
  isAuthenticated: boolean,
  userId: string | null,
  onNotify: (message: string) => void
): SonusConnectController {
  const castBridge = typeof window !== 'undefined' ? window.sonusDesktop?.cast : undefined;
  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);

  const clientRef = useRef<StompConnectClient | null>(null);
  const lastCastDispatchRef = useRef<{ deviceId: string; trackId: string; at: number } | null>(null);
  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;

  const [selfDeviceId] = useState(() => getOrCreateDesktopDeviceId());
  const selfDeviceNameRef = useRef(getDesktopDeviceName());

  const storeSelfDeviceId = useDesktopConnectStore((s) => s.selfDeviceId);
  const connectionStatus = useDesktopConnectStore((s) => s.connectionStatus);
  const sonusDevices = useDesktopConnectStore((s) => s.sonusDevices);
  const localCastDevices = useDesktopConnectStore((s) => s.localCastDevices);
  const activeDeviceId = useDesktopConnectStore((s) => s.activeDeviceId);
  const activeCastDevice = useDesktopConnectStore((s) => s.activeCastDevice);
  const remotePlaybackState = useDesktopConnectStore((s) => s.remotePlaybackState);

  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const currentTrackId = usePlayerStore((s) => s.currentTrack?.id ?? null);
  const volume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const queueLength = usePlayerStore((s) => s.queue.length);

  const handleIncomingCommand = useCallback(
    async (cmd: ConnectCommandMessage) => {
      if (cmd.targetDeviceId && cmd.targetDeviceId !== selfDeviceId) {
        return;
      }

      const payload = cmd.payload ?? {};
      const store = playerStore.getState();

      switch (cmd.action) {
        case 'TRANSFER_PLAYBACK': {
          // Stop any active local Cast session first
          if (desktopConnectStore.getState().activeCastDevice && castBridge) {
            await castBridge.stop().catch(() => {});
            desktopConnectStore.getState().setActiveCastDevice(null);
          }

          const queue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : [];
          const track = (payload.currentTrack as Track | null) ?? null;
          const currentIndex =
            typeof payload.currentIndex === 'number' ? payload.currentIndex : 0;
          const positionMs =
            typeof payload.positionMs === 'number' ? Math.max(0, payload.positionMs) : 0;
          const shouldPlay = payload.isPlaying !== false;

          if (typeof payload.volume === 'number') {
            store.setVolume(payload.volume);
          }
          if (typeof payload.repeatMode === 'string') {
            playerStore.setState({ repeatMode: payload.repeatMode as RepeatMode });
          }

          desktopConnectStore.getState().setActiveDeviceId(selfDeviceId);

          if (track) {
            const targetQueue = queue.length > 0 ? queue : [track];
            const idx = Math.max(
              0,
              targetQueue.findIndex((t) => t.id === track.id) !== -1
                ? targetQueue.findIndex((t) => t.id === track.id)
                : currentIndex
            );
            if (positionMs > 0) {
              scheduleSeekAfterTrackLoad(positionMs);
            }
            await store.playQueue(targetQueue, idx);
            if (!shouldPlay) {
              store.setIsPlaying(false);
            }
          }
          clientRef.current?.publishPlaybackState(buildLocalPlaybackSnapshot(true));
          break;
        }
        case 'PLAY_TRACK': {
          const track = payload.track as Track | undefined;
          const trackId = typeof payload.trackId === 'string' ? payload.trackId : track?.id;
          const positionMs =
            typeof payload.positionMs === 'number' ? Math.max(0, payload.positionMs) : 0;
          const queue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : undefined;

          desktopConnectStore.getState().setActiveDeviceId(selfDeviceId);

          if (track) {
            const targetQueue = queue && queue.length > 0 ? queue : [track];
            const idx = Math.max(0, targetQueue.findIndex((t) => t.id === track.id));
            if (positionMs > 0) {
              scheduleSeekAfterTrackLoad(positionMs);
            }
            await store.playQueue(targetQueue, idx);
          } else if (trackId) {
            const fetched = await apiClient.getTrack(trackId).catch(() => null);
            if (fetched) {
              if (positionMs > 0) {
                scheduleSeekAfterTrackLoad(positionMs);
              }
              await store.playTrack(fetched, [fetched]);
            }
          }
          clientRef.current?.publishPlaybackState(buildLocalPlaybackSnapshot(true));
          break;
        }
        case 'PAUSE': {
          store.setIsPlaying(false);
          if (payload.reason === 'TRANSFERRED_TO_ANOTHER_DEVICE') {
            const newActive =
              typeof payload.newActiveDeviceId === 'string'
                ? payload.newActiveDeviceId
                : null;
            if (newActive) {
              desktopConnectStore.getState().setActiveDeviceId(newActive);
            }
          }
          clientRef.current?.publishPlaybackState(buildLocalPlaybackSnapshot(false));
          break;
        }
        case 'RESUME': {
          store.setIsPlaying(true);
          clientRef.current?.publishPlaybackState(buildLocalPlaybackSnapshot(true));
          break;
        }
        case 'SEEK': {
          const pos = typeof payload.positionMs === 'number' ? Math.max(0, payload.positionMs) : 0;
          requestImmediateAudioSeek(pos);
          clientRef.current?.publishPlaybackState(buildLocalPlaybackSnapshot(true));
          break;
        }
        case 'NEXT': {
          await store.nextTrack();
          clientRef.current?.publishPlaybackState(buildLocalPlaybackSnapshot(true));
          break;
        }
        case 'PREV': {
          await store.previousTrack();
          clientRef.current?.publishPlaybackState(buildLocalPlaybackSnapshot(true));
          break;
        }
        case 'SET_VOLUME': {
          if (typeof payload.volume === 'number') {
            store.setVolume(Math.max(0, Math.min(1, payload.volume)));
            clientRef.current?.publishPlaybackState(buildLocalPlaybackSnapshot(true));
          }
          break;
        }
        case 'SYNC_QUEUE': {
          if (Array.isArray(payload.queue)) {
            const queue = payload.queue as Track[];
            const currentIndex =
              typeof payload.currentIndex === 'number' ? payload.currentIndex : 0;
            playerStore.setState({ queue, currentIndex });
          }
          break;
        }
        default:
          break;
      }
    },
    [castBridge, selfDeviceId]
  );

  // Start / stop STOMP Connect client based on auth & online state
  useEffect(() => {
    desktopConnectStore
      .getState()
      .setSelfIdentity(selfDeviceId, selfDeviceNameRef.current, 'SONUS_DESKTOP');

    if (!isAuthenticated || !userId || !isOnline || manualOfflineMode) {
      clientRef.current?.stop();
      clientRef.current = null;
      return;
    }

    const client = new StompConnectClient(apiClient, {
      onStatusChange: (status) => {
        desktopConnectStore.getState().setConnectionStatus(status);
      },
      onDevicesSnapshot: (snapshot) => {
        if (snapshot.trustedDeviceIds?.length) {
          saveTrustedDeviceIds(snapshot.trustedDeviceIds);
        }
        desktopConnectStore.getState().applySessionSnapshot(snapshot);
      },
      onCommand: (cmd) => {
        void handleIncomingCommand(cmd);
      },
      onPlaybackState: (state) => {
        desktopConnectStore.getState().applyRemotePlaybackState(state);
      },
    });

    clientRef.current = client;
    client.start({
      deviceId: selfDeviceId,
      deviceName: selfDeviceNameRef.current,
      type: 'SONUS_DESKTOP',
      platform: window.sonusDesktop?.platform || 'web',
      capabilities: ['audio', 'cast'],
      trustedDeviceIds: loadTrustedDeviceIds(),
    });

    const handleWake = () => {
      client.reconnectNow();
    };
    window.addEventListener('focus', handleWake);
    window.addEventListener('online', handleWake);

    return () => {
      window.removeEventListener('focus', handleWake);
      window.removeEventListener('online', handleWake);
      client.stop();
      if (clientRef.current === client) {
        clientRef.current = null;
      }
    };
  }, [handleIncomingCommand, isAuthenticated, isOnline, manualOfflineMode, selfDeviceId, userId]);

  const castTrackToTv = useCallback(
    async (
      device: ConnectDevice,
      track: Track,
      positionMs: number,
      allowDuplicate = false
    ) => {
      if (!castBridge) {
        notifyRef.current('Przesyłanie na TV jest dostępne w aplikacji desktopowej Electron.');
        return;
      }
      const now = Date.now();
      const prevDispatch = lastCastDispatchRef.current;
      if (
        !allowDuplicate &&
        prevDispatch &&
        prevDispatch.deviceId === device.deviceId &&
        prevDispatch.trackId === track.id &&
        now - prevDispatch.at < 1500
      ) {
        return;
      }
      lastCastDispatchRef.current = { deviceId: device.deviceId, trackId: track.id, at: now };
      try {
        let castUrl: string;
        let title = track.title;
        let artist = track.artist;
        let coverUrl: string | null = track.coverUrl ?? null;
        let mimeType: string | null = 'audio/mpeg';
        let durationMs = track.durationMs ?? 0;
        let authToken: string | null = null;

        try {
          const castInfo = await apiClient.createCastUrl(track.id, 'mp3');
          castUrl = castInfo.castUrl;
          title = castInfo.title;
          artist = castInfo.artist;
          coverUrl = castInfo.coverUrl;
          mimeType = castInfo.mimeType;
          durationMs = castInfo.durationMs || durationMs;
        } catch {
          // Fallback if backend server hasn't been updated with /cast-url yet
          const playback = await apiClient.resolvePlayback(track.id);
          castUrl = apiClient.resolveAudioSourceUrl(playback);
          mimeType = playback.mimeType || 'audio/mpeg';
          if (playback.mode !== 'PRESIGNED_URL') {
            const tokens = await apiClient.getStoredTokens();
            authToken = tokens?.accessToken ?? null;
          }
        }

        playerStore.getState().setIsPlaying(false);
        await castBridge.play(device.deviceId, {
          url: castUrl,
          title,
          artist,
          album: track.album ?? null,
          coverUrl,
          mimeType,
          durationMs,
          positionMs,
          authToken,
        });
        desktopConnectStore.getState().setActiveCastDevice(device);
        const s = playerStore.getState();
        desktopConnectStore.getState().applyRemotePlaybackState({
          deviceId: device.deviceId,
          isActive: true,
          isPlaying: true,
          currentTrack: track,
          positionMs,
          durationMs: durationMs || track.durationMs || 0,
          volume: s.isMuted ? 0 : s.volume,
          queue: s.queue,
          currentIndex: s.currentIndex,
          repeatMode: s.repeatMode,
          shuffle: s.shuffle,
          autoplayEnabled: s.autoplayEnabled,
          updatedAt: Date.now(),
        });
        notifyRef.current(`Odtwarzanie na: ${device.deviceName}`);
      } catch (err) {
        notifyRef.current(
          err instanceof Error ? err.message : `Nie udało się połączyć z ${device.deviceName}`
        );
      }
    },
    [castBridge]
  );

  // Subscribe to Electron local TV Cast discovery, live playback status & track-ended auto-advance
  useEffect(() => {
    if (!castBridge) {
      return;
    }
    const applyPayload = (payload: DesktopCastStatusPayload | null) => {
      if (!payload) {
        return;
      }
      if (payload.hostname && payload.hostname.trim().length > 0) {
        selfDeviceNameRef.current = `${payload.hostname.trim()} · Komputer`;
      }
      const mapped = payload.devices.map(mapRawCastDevice);
      desktopConnectStore.getState().setLocalCastDevices(mapped);
      const activeTv = payload.activeDevice ? mapRawCastDevice(payload.activeDevice) : null;
      desktopConnectStore.getState().setActiveCastDevice(activeTv);

      if (activeTv && payload.playback) {
        const local = playerStore.getState();
        desktopConnectStore.getState().applyRemotePlaybackState({
          deviceId: activeTv.deviceId,
          isActive: true,
          isPlaying: payload.playback.isPlaying,
          currentTrack: local.currentTrack,
          positionMs: payload.playback.positionMs,
          durationMs:
            payload.playback.durationMs ||
            local.durationMs ||
            local.currentTrack?.durationMs ||
            0,
          volume: payload.playback.volume,
          queue: local.queue,
          currentIndex: local.currentIndex,
          repeatMode: local.repeatMode,
          shuffle: local.shuffle,
          autoplayEnabled: local.autoplayEnabled,
          updatedAt: payload.playback.updatedAt,
        });
      }
    };

    void castBridge.getStatus().then(applyPayload).catch(() => {});
    const unsubStatus = castBridge.onStatusChanged(applyPayload);
    const unsubEnded = castBridge.onTrackEnded(() => {
      void (async () => {
        const activeTv = desktopConnectStore.getState().activeCastDevice;
        if (!activeTv) {
          return;
        }
        const beforeTrack = playerStore.getState().currentTrack;
        const repeat = playerStore.getState().repeatMode;

        if (repeat === 'ONE' && beforeTrack) {
          await castTrackToTv(activeTv, beforeTrack, 0, true);
          return;
        }

        await playerStore.getState().handleTrackEnded();
        const after = playerStore.getState();
        // Keep local audio paused while advancing on TV
        after.setIsPlaying(false);
        if (after.currentTrack && after.currentTrack.id !== beforeTrack?.id) {
          await castTrackToTv(activeTv, after.currentTrack, 0);
        } else if (after.currentTrack && repeat === 'ALL') {
          await castTrackToTv(activeTv, after.currentTrack, 0, true);
        }
      })();
    });

    return () => {
      unsubStatus();
      unsubEnded();
    };
  }, [castBridge, castTrackToTv]);

  // Publish playback state immediately on state changes & every 1s while playing locally
  useEffect(() => {
    const client = clientRef.current;
    if (!client || connectionStatus !== 'connected') {
      return;
    }
    const isRemote = desktopConnectStore.getState().isRemoteMode();
    if (isRemote) {
      return;
    }

    client.publishPlaybackState(buildLocalPlaybackSnapshot(isPlaying));

    if (!isPlaying) {
      return;
    }
    const timer = window.setInterval(() => {
      if (!desktopConnectStore.getState().isRemoteMode()) {
        client.publishPlaybackState(buildLocalPlaybackSnapshot(true));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [connectionStatus, currentTrackId, isMuted, isPlaying, queueLength, volume]);

  const stopCasting = useCallback(async () => {
    if (castBridge) {
      await castBridge.stop().catch(() => {});
    }
    desktopConnectStore.getState().setActiveCastDevice(null);
  }, [castBridge]);

  const reclaimToThisDevice = useCallback(async () => {
    const state = desktopConnectStore.getState();
    if (state.activeCastDevice) {
      const tvPosMs = state.remotePlaybackState?.positionMs ?? 0;
      const tvWasPlaying = state.remotePlaybackState?.isPlaying !== false;
      await stopCasting();
      if (tvPosMs > 0) {
        requestImmediateAudioSeek(tvPosMs);
      }
      playerStore.getState().setIsPlaying(tvWasPlaying);
      notifyRef.current('Przełączono odtwarzanie na ten komputer');
      return;
    }

    const remoteState = state.remotePlaybackState;
    const remoteDeviceId = state.activeDeviceId;
    if (remoteDeviceId && remoteDeviceId !== selfDeviceId) {
      clientRef.current?.sendCommand(remoteDeviceId, 'PAUSE', {
        reason: 'TRANSFERRED_TO_ANOTHER_DEVICE',
        newActiveDeviceId: selfDeviceId,
      });
    }

    desktopConnectStore.getState().setActiveDeviceId(selfDeviceId);

    if (remoteState?.currentTrack) {
      const targetQueue =
        remoteState.queue && remoteState.queue.length > 0
          ? remoteState.queue
          : [remoteState.currentTrack];
      const idx = Math.max(
        0,
        targetQueue.findIndex((t) => t.id === remoteState.currentTrack!.id)
      );
      if (remoteState.positionMs > 0) {
        scheduleSeekAfterTrackLoad(remoteState.positionMs);
      }
      await playerStore.getState().playQueue(targetQueue, idx);
      if (!remoteState.isPlaying) {
        playerStore.getState().setIsPlaying(false);
      }
    }
    clientRef.current?.publishPlaybackState(buildLocalPlaybackSnapshot(true));
    notifyRef.current('Przełączono odtwarzanie na ten komputer');
  }, [selfDeviceId, stopCasting]);

  const selectDevice = useCallback(
    async (device: ConnectDevice) => {
      if (device.isCurrentDevice || device.deviceId === selfDeviceId) {
        await reclaimToThisDevice();
        return;
      }

      const localPlayer = playerStore.getState();
      const remoteState = desktopConnectStore.getState().remotePlaybackState;
      const isCurrentlyRemote = desktopConnectStore.getState().isRemoteMode();
      const activeTrack = isCurrentlyRemote
        ? (remoteState?.currentTrack ?? localPlayer.currentTrack)
        : localPlayer.currentTrack;
      const activePositionMs = isCurrentlyRemote
        ? (remoteState?.positionMs ?? 0)
        : localPlayer.positionMs;

      if (device.type === 'CHROMECAST' || device.type === 'DLNA') {
        // Pause any other Sonus device if currently playing remotely
        const prevActive = desktopConnectStore.getState().activeDeviceId;
        if (prevActive && prevActive !== selfDeviceId) {
          clientRef.current?.sendCommand(prevActive, 'PAUSE', {
            reason: 'TRANSFERRED_TO_ANOTHER_DEVICE',
            newActiveDeviceId: device.deviceId,
          });
        }
        if (!activeTrack) {
          notifyRef.current('Wybierz najpierw utwór do odtworzenia na TV.');
          return;
        }
        await castTrackToTv(device, activeTrack, activePositionMs);
        return;
      }

      // Transfer playback to another Sonus device (Desktop / Mobile) via Spring WebSocket Hub
      if (desktopConnectStore.getState().activeCastDevice) {
        await stopCasting();
      }
      localPlayer.setIsPlaying(false);
      desktopConnectStore.getState().setActiveDeviceId(device.deviceId);
      const snapshot = buildLocalPlaybackSnapshot(true);
      snapshot.isPlaying = true;
      clientRef.current?.transferPlayback(device.deviceId, snapshot);
      notifyRef.current(`Odtwarzanie na: ${device.deviceName}`);
    },
    [castTrackToTv, reclaimToThisDevice, selfDeviceId, stopCasting]
  );

  const refreshDevices = useCallback(async () => {
    clientRef.current?.refreshDevicesSnapshot();
    if (castBridge) {
      await castBridge.refreshDevices().catch(() => {});
    }
  }, [castBridge]);

  const sendRemoteCommand = useCallback(
    async (action: ConnectCommandAction, payload: Record<string, unknown> = {}) => {
      const state = desktopConnectStore.getState();
      if (state.activeCastDevice && castBridge) {
        switch (action) {
          case 'PAUSE':
            await castBridge.pause();
            break;
          case 'RESUME':
            await castBridge.resume();
            break;
          case 'SEEK':
            if (typeof payload.positionMs === 'number') {
              await castBridge.seek(payload.positionMs);
            }
            break;
          case 'SET_VOLUME':
            if (typeof payload.volume === 'number') {
              await castBridge.setVolume(payload.volume);
            }
            break;
          case 'NEXT': {
            await playerStore.getState().nextTrack(true);
            playerStore.getState().setIsPlaying(false);
            const next = playerStore.getState().currentTrack;
            if (next) {
              await castTrackToTv(state.activeCastDevice, next, 0);
            }
            break;
          }
          case 'PREV': {
            await playerStore.getState().previousTrack();
            playerStore.getState().setIsPlaying(false);
            const prev = playerStore.getState().currentTrack;
            if (prev) {
              await castTrackToTv(state.activeCastDevice, prev, 0);
            }
            break;
          }
          case 'PLAY_TRACK': {
            const track = payload.track as Track | undefined;
            const posMs = typeof payload.positionMs === 'number' ? payload.positionMs : 0;
            if (track) {
              const s = playerStore.getState();
              const foundIdx = s.queue.findIndex((t) => t.id === track.id);
              if (foundIdx >= 0) {
                playerStore.setState({ currentTrack: track, currentIndex: foundIdx, isPlaying: false });
              } else {
                playerStore.setState({ currentTrack: track, isPlaying: false });
              }
              await castTrackToTv(state.activeCastDevice, track, posMs);
            }
            break;
          }
          default:
            break;
        }
        return;
      }

      const targetId = state.activeDeviceId;
      if (targetId && targetId !== selfDeviceId) {
        clientRef.current?.sendCommand(targetId, action, payload);
      }
    },
    [castBridge, castTrackToTv, selfDeviceId]
  );

  const devices = useMemo(
    () => desktopConnectStore.getState().getUnifiedDevices(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sonusDevices, localCastDevices, activeDeviceId, activeCastDevice, selfDeviceId, storeSelfDeviceId]
  );

  const activeDevice = useMemo(
    () => desktopConnectStore.getState().getActiveDevice(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sonusDevices, localCastDevices, activeDeviceId, activeCastDevice, selfDeviceId, storeSelfDeviceId]
  );

  const isRemoteMode = Boolean(
    activeCastDevice || (activeDeviceId && activeDeviceId !== selfDeviceId)
  );

  return {
    devices,
    activeDevice,
    activeCastDevice,
    isRemoteMode,
    isConnected: connectionStatus === 'connected',
    remotePlaybackState,
    selectDevice,
    refreshDevices,
    sendRemoteCommand,
    stopCasting,
    reclaimToThisDevice,
  };
}
