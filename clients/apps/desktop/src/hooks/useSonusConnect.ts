import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  connectStore,
  generateDeviceUuid,
  StompConnectClient,
  type ConnectCommandAction,
  type ConnectCommandMessage,
  type ConnectDevice,
  type ConnectSessionState,
  type ConnectStateUpdatePayload,
  type ConnectStoreState,
  type RepeatMode,
  type Track,
} from '@sonus/shared';
import { useStore } from 'zustand';
import {
  requestImmediateAudioSeek,
  scheduleSeekAfterTrackLoad,
} from '../lib/audioBridge';
import { apiClient, playerStore, useOfflineStore, usePlayerStore } from '../lib/sonus';

const DEVICE_ID_KEY = 'sonus.desktop.connect.deviceId.v2';
const PERIODIC_SYNC_INTERVAL_MS = 10_000;

export function useConnectStore<T>(selector: (state: ConnectStoreState) => T): T {
  return useStore(connectStore, selector);
}

function getOrCreateDesktopDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.trim().length > 0) {
      return existing.trim();
    }
    const generated = generateDeviceUuid();
    window.localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return generateDeviceUuid();
  }
}

function buildLocalStatePayload(overridePosMs?: number): ConnectStateUpdatePayload {
  const s = playerStore.getState();
  return {
    queue: s.queue,
    currentIndex: s.currentIndex,
    currentTrackId: s.currentTrack?.id ?? null,
    currentTrack: s.currentTrack,
    positionMs: Math.max(0, Math.round(overridePosMs ?? s.positionMs)),
    durationMs: Math.max(0, Math.round(s.durationMs || s.currentTrack?.durationMs || 0)),
    isPlaying: s.isPlaying,
    volume: s.isMuted ? 0 : s.volume,
    repeatMode: s.repeatMode,
    shuffle: s.shuffle,
    autoplayEnabled: s.autoplayEnabled,
  };
}

export interface SonusConnectController {
  devices: ConnectDevice[];
  activeDevice: ConnectDevice | null;
  isActiveDevice: boolean;
  isRemoteMode: boolean;
  isConnected: boolean;
  remotePlaybackState: ConnectSessionState | null;
  selectDevice: (device: ConnectDevice) => Promise<void>;
  refreshDevices: () => Promise<void>;
  sendRemoteCommand: (
    action: ConnectCommandAction,
    payload?: Record<string, unknown>
  ) => Promise<void>;
  reclaimToThisDevice: () => Promise<void>;
  publishLocalSeek: (positionMs: number) => void;
}

export function useSonusConnect(
  isAuthenticated: boolean,
  userId: string | null,
  onNotify: (message: string) => void
): SonusConnectController {
  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);

  const clientRef = useRef<StompConnectClient | null>(null);
  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;

  const [myDeviceId] = useState(() => getOrCreateDesktopDeviceId());
  const deviceNameRef = useRef('Komputer');
  const platform = typeof window !== 'undefined' ? window.sonusDesktop?.platform || 'web' : 'web';

  const storeDeviceId = useConnectStore((s) => s.myDeviceId);
  const connectionStatus = useConnectStore((s) => s.connectionStatus);
  const rawDevices = useConnectStore((s) => s.devices);
  const activeDeviceId = useConnectStore((s) => s.activeDeviceId);
  const isActiveDevice = useConnectStore((s) => s.isActiveDevice);
  const isRemoteControlling = useConnectStore((s) => s.isRemoteControlling);
  const remoteState = useConnectStore((s) => s.remoteState);

  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const currentTrackId = usePlayerStore((s) => s.currentTrack?.id ?? null);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const volume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const queueLength = usePlayerStore((s) => s.queue.length);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const autoplayEnabled = usePlayerStore((s) => s.autoplayEnabled);

  // Resolve OS hostname via Electron preload IPC (sandbox-safe)
  useEffect(() => {
    const getInfo = window.sonusDesktop?.getDeviceInfo;
    if (!getInfo) {
      return;
    }
    void getInfo()
      .then((info) => {
        const host = info?.hostname?.trim();
        if (host) {
          deviceNameRef.current = `${host} · Komputer`;
          connectStore
            .getState()
            .setIdentity(myDeviceId, deviceNameRef.current, 'DESKTOP', info.platform || platform);
          clientRef.current?.updateIdentityName(deviceNameRef.current);
        }
      })
      .catch(() => {});
  }, [myDeviceId, platform]);

  const handleIncomingCommand = useCallback(
    async (cmd: ConnectCommandMessage) => {
      if (cmd.targetDeviceId && cmd.targetDeviceId !== myDeviceId) {
        return;
      }

      const payload = cmd.payload ?? {};
      const store = playerStore.getState();

      switch (cmd.action) {
        case 'PAUSE_LOCAL': {
          store.setIsPlaying(false);
          if (typeof payload.newActiveDeviceId === 'string') {
            connectStore.getState().setActiveDeviceId(payload.newActiveDeviceId);
          }
          break;
        }

        case 'LOAD_STATE': {
          const queue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : [];
          const track = (payload.currentTrack as Track | null) ?? null;
          const currentIdx =
            typeof payload.currentIndex === 'number' ? payload.currentIndex : 0;
          const positionMs =
            typeof payload.positionMs === 'number' ? Math.max(0, Math.round(payload.positionMs)) : 0;
          const shouldPlay = payload.isPlaying !== false;

          if (typeof payload.volume === 'number') {
            store.setVolume(Math.max(0, Math.min(1, payload.volume)));
          }
          if (typeof payload.repeatMode === 'string') {
            playerStore.setState({ repeatMode: payload.repeatMode as RepeatMode });
          }
          if (typeof payload.shuffle === 'boolean') {
            playerStore.setState({ shuffle: payload.shuffle });
          }
          if (typeof payload.autoplayEnabled === 'boolean') {
            playerStore.setState({ autoplayEnabled: payload.autoplayEnabled });
          }

          connectStore.getState().setActiveDeviceId(myDeviceId);

          let resolvedTrack = track;
          if (!resolvedTrack && typeof payload.currentTrackId === 'string') {
            resolvedTrack =
              queue.find((t) => t.id === payload.currentTrackId) ??
              (await apiClient.getTrack(payload.currentTrackId).catch(() => null));
          }

          const targetQueue = queue.length > 0 ? queue : resolvedTrack ? [resolvedTrack] : [];
          if (targetQueue.length > 0) {
            const foundIdx = resolvedTrack
              ? targetQueue.findIndex((t) => t.id === resolvedTrack!.id)
              : -1;
            const safeIdx = Math.min(
              Math.max(0, foundIdx >= 0 ? foundIdx : currentIdx),
              targetQueue.length - 1
            );
            const targetTrack = targetQueue[safeIdx];

            if (store.currentTrack?.id === targetTrack.id && store.resolvedAudioUrl) {
              playerStore.setState({ queue: targetQueue, currentIndex: safeIdx });
              if (positionMs > 0) {
                requestImmediateAudioSeek(positionMs);
              }
              store.setIsPlaying(shouldPlay);
            } else {
              if (positionMs > 0) {
                scheduleSeekAfterTrackLoad(positionMs);
              }
              await store.playQueue(targetQueue, safeIdx);
              if (!shouldPlay) {
                store.setIsPlaying(false);
              }
            }
          }

          clientRef.current?.publishState(buildLocalStatePayload(positionMs));
          break;
        }

        case 'PLAY': {
          store.setIsPlaying(true);
          clientRef.current?.publishState(buildLocalStatePayload());
          break;
        }

        case 'PAUSE': {
          store.setIsPlaying(false);
          clientRef.current?.publishState(buildLocalStatePayload());
          break;
        }

        case 'SEEK': {
          const pos = typeof payload.positionMs === 'number' ? Math.max(0, payload.positionMs) : 0;
          requestImmediateAudioSeek(pos);
          clientRef.current?.publishState(buildLocalStatePayload(pos));
          break;
        }

        case 'NEXT': {
          await store.nextTrack(true);
          clientRef.current?.publishState(buildLocalStatePayload(0));
          break;
        }

        case 'PREV': {
          await store.previousTrack();
          clientRef.current?.publishState(buildLocalStatePayload(0));
          break;
        }

        case 'SET_VOLUME': {
          if (typeof payload.volume === 'number') {
            store.setVolume(Math.max(0, Math.min(1, payload.volume)));
            clientRef.current?.publishState(buildLocalStatePayload());
          }
          break;
        }

        case 'SET_QUEUE': {
          const queue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : [];
          const track = (payload.currentTrack as Track | undefined) ?? undefined;
          const trackId =
            typeof payload.currentTrackId === 'string'
              ? payload.currentTrackId
              : typeof payload.trackId === 'string'
                ? payload.trackId
                : track?.id;
          const posMs =
            typeof payload.positionMs === 'number' ? Math.max(0, payload.positionMs) : 0;
          const idx = typeof payload.currentIndex === 'number' ? payload.currentIndex : 0;

          if (queue.length > 0) {
            const safeIdx = Math.min(Math.max(0, idx), queue.length - 1);
            if (posMs > 0) {
              scheduleSeekAfterTrackLoad(posMs);
            }
            await store.playQueue(queue, safeIdx);
          } else if (track) {
            if (posMs > 0) {
              scheduleSeekAfterTrackLoad(posMs);
            }
            await store.playTrack(track, [track]);
          } else if (trackId) {
            const fetched = await apiClient.getTrack(trackId).catch(() => null);
            if (fetched) {
              if (posMs > 0) {
                scheduleSeekAfterTrackLoad(posMs);
              }
              await store.playTrack(fetched, [fetched]);
            }
          }
          clientRef.current?.publishState(buildLocalStatePayload(posMs));
          break;
        }

        default:
          break;
      }
    },
    [myDeviceId]
  );

  // Start / stop STOMP Connect 2.0 client based on auth & online state
  useEffect(() => {
    connectStore.getState().setIdentity(myDeviceId, deviceNameRef.current, 'DESKTOP', platform);

    if (!isAuthenticated || !userId || !isOnline || manualOfflineMode) {
      connectStore.getState().attachClient(null);
      clientRef.current?.stop();
      clientRef.current = null;
      return;
    }

    const client = new StompConnectClient(apiClient, {
      onStatusChange: (status) => {
        connectStore.getState().setConnectionStatus(status);
      },
      onImportUpdate: (job) => {
        window.dispatchEvent(new CustomEvent('sonus:import-update', { detail: job }));
      },
      onInitialState: (response) => {
        connectStore.getState().applyConnectStateResponse(response);
      },
      onDevicesMessage: (message) => {
        connectStore.getState().applyDevicesMessage(message);
      },
      onSessionState: (session) => {
        connectStore.getState().applySessionState(session);
      },
      onCommand: (cmd) => {
        void handleIncomingCommand(cmd);
      },
    });

    clientRef.current = client;
    connectStore.getState().attachClient(client);
    client.start({
      deviceId: myDeviceId,
      name: deviceNameRef.current,
      type: 'DESKTOP',
      platform,
    });

    const handleWake = () => {
      client.reconnectNow();
    };
    window.addEventListener('focus', handleWake);
    window.addEventListener('online', handleWake);

    return () => {
      window.removeEventListener('focus', handleWake);
      window.removeEventListener('online', handleWake);
      connectStore.getState().attachClient(null);
      client.stop();
      if (clientRef.current === client) {
        clientRef.current = null;
      }
    };
  }, [handleIncomingCommand, isAuthenticated, isOnline, manualOfflineMode, myDeviceId, platform, userId]);

  // Publish state immediately on local playback changes & sync every 10s while playing (zero spam)
  useEffect(() => {
    const client = clientRef.current;
    if (!client || connectionStatus !== 'connected') {
      return;
    }
    if (connectStore.getState().isRemoteControlling) {
      return;
    }

    const hasTrack = Boolean(playerStore.getState().currentTrack);
    if (hasTrack || connectStore.getState().activeDeviceId === myDeviceId) {
      client.publishState(buildLocalStatePayload());
    }

    if (!isPlaying) {
      return;
    }
    const timer = window.setInterval(() => {
      if (!connectStore.getState().isRemoteControlling && playerStore.getState().isPlaying) {
        client.publishState(buildLocalStatePayload());
      }
    }, PERIODIC_SYNC_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [
    autoplayEnabled,
    connectionStatus,
    currentIndex,
    currentTrackId,
    isMuted,
    isPlaying,
    myDeviceId,
    queueLength,
    repeatMode,
    shuffle,
    volume,
  ]);

  const publishLocalSeek = useCallback((positionMs: number) => {
    if (connectStore.getState().isRemoteControlling) {
      return;
    }
    clientRef.current?.publishState(buildLocalStatePayload(positionMs));
  }, []);

  const reclaimToThisDevice = useCallback(async () => {
    const sent = connectStore.getState().transferPlayback(myDeviceId);
    if (!sent) {
      connectStore.getState().setActiveDeviceId(myDeviceId);
    }
    notifyRef.current('Przełączono odtwarzanie na ten komputer');
  }, [myDeviceId]);

  const selectDevice = useCallback(
    async (device: ConnectDevice) => {
      if (device.isCurrentDevice || device.deviceId === myDeviceId) {
        await reclaimToThisDevice();
        return;
      }

      const localPlayer = playerStore.getState();
      const wasLocalOwner = !connectStore.getState().isRemoteControlling;
      const snapshot =
        wasLocalOwner && localPlayer.currentTrack
          ? { ...buildLocalStatePayload(), isPlaying: true }
          : null;

      localPlayer.setIsPlaying(false);
      connectStore.getState().transferPlayback(device.deviceId, snapshot);
      notifyRef.current(`Odtwarzanie na: ${device.name}`);
    },
    [myDeviceId, reclaimToThisDevice]
  );

  const refreshDevices = useCallback(async () => {
    connectStore.getState().refreshState();
  }, []);

  const sendRemoteCommand = useCallback(
    async (action: ConnectCommandAction, payload: Record<string, unknown> = {}) => {
      connectStore.getState().sendCommand(action, payload);
    },
    []
  );

  const devices = useMemo(
    () => connectStore.getState().getOrderedDevices(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawDevices, activeDeviceId, myDeviceId, storeDeviceId]
  );

  const activeDevice = useMemo(
    () => connectStore.getState().getActiveDevice(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawDevices, activeDeviceId, myDeviceId, storeDeviceId]
  );

  return {
    devices,
    activeDevice,
    isActiveDevice,
    isRemoteMode: isRemoteControlling,
    isConnected: connectionStatus === 'connected',
    remotePlaybackState: remoteState,
    selectDevice,
    refreshDevices,
    sendRemoteCommand,
    reclaimToThisDevice,
    publishLocalSeek,
  };
}
