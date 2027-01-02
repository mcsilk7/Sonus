import { useCallback, useEffect, useRef, useState } from 'react';
import {
  generateDeviceUuid,
  StompConnectClient,
  type ConnectCommandMessage,
  type ConnectStateUpdatePayload,
  type RepeatMode,
  type Track,
} from '@sonus/shared';
import {
  requestImmediateAudioSeek,
  scheduleSeekAfterTrackLoad,
} from '../lib/audioBridge';
import {
  tvApiClient,
  tvConnectStore,
  tvPlayerStore,
  useTvConnectStore,
  useTvPlayerStore,
} from '../lib/sonus';

const DEVICE_ID_KEY = 'sonus.webtv.connect.deviceId.v2';
const PERIODIC_SYNC_INTERVAL_MS = 10_000;

function getOrCreateDeviceId(): string {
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

function detectTvName(username?: string): { name: string; platform: string } {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Tizen/i.test(ua)) {
    return {
      name: username ? `Samsung TV (${username})` : 'Samsung Smart TV',
      platform: 'samsung-tizen',
    };
  }
  if (/Web0S|WebOS/i.test(ua)) {
    return {
      name: username ? `LG TV (${username})` : 'LG Smart TV',
      platform: 'lg-webos',
    };
  }
  return {
    name: username ? `Sonus TV (${username})` : 'Sonus Smart TV',
    platform: 'web-tv',
  };
}

function buildTvStatePayload(overridePosMs?: number): ConnectStateUpdatePayload {
  const s = tvPlayerStore.getState();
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

export function useTvConnect(
  isAuthenticated: boolean,
  userId: string | null,
  username: string | undefined,
  onNavigateToNowPlaying: () => void
) {
  const clientRef = useRef<StompConnectClient | null>(null);
  const navRef = useRef(onNavigateToNowPlaying);
  navRef.current = onNavigateToNowPlaying;

  const [myDeviceId] = useState(() => getOrCreateDeviceId());
  const connectionStatus = useTvConnectStore((s) => s.connectionStatus);
  const myDeviceName = useTvConnectStore((s) => s.myDeviceName);

  const isPlaying = useTvPlayerStore((s) => s.isPlaying);
  const currentTrackId = useTvPlayerStore((s) => s.currentTrack?.id ?? null);
  const currentIndex = useTvPlayerStore((s) => s.currentIndex);
  const volume = useTvPlayerStore((s) => s.volume);
  const isMuted = useTvPlayerStore((s) => s.isMuted);
  const queueLength = useTvPlayerStore((s) => s.queue.length);
  const repeatMode = useTvPlayerStore((s) => s.repeatMode);
  const shuffle = useTvPlayerStore((s) => s.shuffle);

  const handleIncomingCommand = useCallback(
    async (cmd: ConnectCommandMessage) => {
      if (cmd.targetDeviceId && cmd.targetDeviceId !== myDeviceId) {
        return;
      }

      const payload = cmd.payload ?? {};
      const store = tvPlayerStore.getState();

      switch (cmd.action) {
        case 'PAUSE_LOCAL': {
          store.setIsPlaying(false);
          if (typeof payload.newActiveDeviceId === 'string') {
            tvConnectStore.getState().setActiveDeviceId(payload.newActiveDeviceId);
          }
          break;
        }

        case 'LOAD_STATE': {
          const queue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : [];
          const incomingTrack = (payload.currentTrack as Track | null) ?? null;
          const idx = typeof payload.currentIndex === 'number' ? payload.currentIndex : 0;
          const positionMs =
            typeof payload.positionMs === 'number' ? Math.max(0, Math.round(payload.positionMs)) : 0;
          const shouldPlay = payload.isPlaying !== false;

          if (typeof payload.volume === 'number') {
            store.setVolume(Math.max(0, Math.min(1, payload.volume)));
          }
          if (typeof payload.repeatMode === 'string') {
            tvPlayerStore.setState({ repeatMode: payload.repeatMode as RepeatMode });
          }
          if (typeof payload.shuffle === 'boolean') {
            tvPlayerStore.setState({ shuffle: payload.shuffle });
          }
          if (typeof payload.autoplayEnabled === 'boolean') {
            tvPlayerStore.setState({ autoplayEnabled: payload.autoplayEnabled });
          }

          tvConnectStore.getState().setActiveDeviceId(myDeviceId);

          let resolvedTrack = incomingTrack;
          if (!resolvedTrack && typeof payload.currentTrackId === 'string') {
            resolvedTrack =
              queue.find((t) => t.id === payload.currentTrackId) ??
              (await tvApiClient.getTrack(payload.currentTrackId).catch(() => null));
          }

          const targetQueue = queue.length > 0 ? queue : resolvedTrack ? [resolvedTrack] : [];
          if (targetQueue.length > 0) {
            const foundIdx = resolvedTrack
              ? targetQueue.findIndex((t) => t.id === resolvedTrack!.id)
              : -1;
            const safeIdx = Math.min(
              Math.max(0, foundIdx >= 0 ? foundIdx : idx),
              targetQueue.length - 1
            );
            const targetTrack = targetQueue[safeIdx];

            // Immediately switch TV to Full Screen Now Playing
            navRef.current();

            if (store.currentTrack?.id === targetTrack.id && store.resolvedAudioUrl) {
              tvPlayerStore.setState({ queue: targetQueue, currentIndex: safeIdx });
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

          clientRef.current?.publishState(buildTvStatePayload(positionMs));
          break;
        }

        case 'PLAY': {
          store.setIsPlaying(true);
          clientRef.current?.publishState(buildTvStatePayload());
          break;
        }

        case 'PAUSE': {
          store.setIsPlaying(false);
          clientRef.current?.publishState(buildTvStatePayload());
          break;
        }

        case 'SEEK': {
          const pos = typeof payload.positionMs === 'number' ? Math.max(0, payload.positionMs) : 0;
          requestImmediateAudioSeek(pos);
          clientRef.current?.publishState(buildTvStatePayload(pos));
          break;
        }

        case 'NEXT': {
          await store.nextTrack(true);
          clientRef.current?.publishState(buildTvStatePayload(0));
          break;
        }

        case 'PREV': {
          await store.previousTrack();
          clientRef.current?.publishState(buildTvStatePayload(0));
          break;
        }

        case 'SET_VOLUME': {
          if (typeof payload.volume === 'number') {
            store.setVolume(Math.max(0, Math.min(1, payload.volume)));
            clientRef.current?.publishState(buildTvStatePayload());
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

          tvConnectStore.getState().setActiveDeviceId(myDeviceId);
          navRef.current();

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
            const fetched = await tvApiClient.getTrack(trackId).catch(() => null);
            if (fetched) {
              if (posMs > 0) {
                scheduleSeekAfterTrackLoad(posMs);
              }
              await store.playTrack(fetched, [fetched]);
            }
          }
          clientRef.current?.publishState(buildTvStatePayload(posMs));
          break;
        }

        default:
          break;
      }
    },
    [myDeviceId]
  );

  useEffect(() => {
    const { name, platform } = detectTvName(username);
    tvConnectStore.getState().setIdentity(myDeviceId, name, 'TV', platform);

    if (!isAuthenticated || !userId) {
      tvConnectStore.getState().attachClient(null);
      clientRef.current?.stop();
      clientRef.current = null;
      return;
    }

    const client = new StompConnectClient(tvApiClient, {
      onStatusChange: (status) => {
        tvConnectStore.getState().setConnectionStatus(status);
      },
      onInitialState: (res) => {
        tvConnectStore.getState().applyConnectStateResponse(res);
      },
      onDevicesMessage: (msg) => {
        tvConnectStore.getState().applyDevicesMessage(msg);
      },
      onSessionState: (session) => {
        tvConnectStore.getState().applySessionState(session);
      },
      onCommand: (cmd) => {
        void handleIncomingCommand(cmd);
      },
    });

    clientRef.current = client;
    tvConnectStore.getState().attachClient(client);
    client.start({
      deviceId: myDeviceId,
      name,
      type: 'TV',
      platform,
    });

    const handleWake = () => client.reconnectNow();
    window.addEventListener('focus', handleWake);
    window.addEventListener('online', handleWake);

    return () => {
      window.removeEventListener('focus', handleWake);
      window.removeEventListener('online', handleWake);
      tvConnectStore.getState().attachClient(null);
      client.stop();
      if (clientRef.current === client) {
        clientRef.current = null;
      }
    };
  }, [handleIncomingCommand, isAuthenticated, myDeviceId, userId, username]);

  // Publish state on local changes + every 10s while playing
  useEffect(() => {
    const client = clientRef.current;
    if (!client || connectionStatus !== 'connected') {
      return;
    }
    if (tvConnectStore.getState().isRemoteControlling) {
      return;
    }
    if (tvPlayerStore.getState().currentTrack || tvConnectStore.getState().activeDeviceId === myDeviceId) {
      client.publishState(buildTvStatePayload());
    }
    if (!isPlaying) {
      return;
    }
    const timer = window.setInterval(() => {
      if (!tvConnectStore.getState().isRemoteControlling && tvPlayerStore.getState().isPlaying) {
        client.publishState(buildTvStatePayload());
      }
    }, PERIODIC_SYNC_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [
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

  const publishTvSeek = useCallback((posMs: number) => {
    if (!tvConnectStore.getState().isRemoteControlling) {
      clientRef.current?.publishState(buildTvStatePayload(posMs));
    }
  }, []);

  const playQueueLocallyOnTv = useCallback(
    async (tracks: Track[], startIndex = 0) => {
      if (tracks.length === 0) return;
      const safeIdx = Math.min(Math.max(0, startIndex), tracks.length - 1);
      tvConnectStore.getState().setActiveDeviceId(myDeviceId);
      navRef.current();
      await tvPlayerStore.getState().playQueue(tracks, safeIdx);
      clientRef.current?.publishState(buildTvStatePayload(0));
    },
    [myDeviceId]
  );

  return {
    myDeviceId,
    myDeviceName,
    connectionStatus,
    publishTvSeek,
    playQueueLocallyOnTv,
  };
}
