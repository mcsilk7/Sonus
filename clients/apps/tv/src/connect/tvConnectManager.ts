import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, type NativeEventSubscription } from 'react-native';
import TrackPlayer from 'react-native-track-player';
import {
  connectStore,
  generateDeviceUuid,
  StompConnectClient,
  type ConnectCommandMessage,
  type ConnectStateUpdatePayload,
  type ConnectStoreState,
  type RepeatMode,
  type Track,
} from '@sonus/shared';
import { useStore } from 'zustand';
import { tvApiClient, tvPlayerStore } from '../lib/sonus';
import { loadAndPlayTvTrack } from '../player/trackPlayerService';

const DEVICE_ID_STORAGE_KEY = 'sonus.tv.connect.deviceId.v2';
const PERIODIC_SYNC_INTERVAL_MS = 10_000;

export const tvConnectStore = connectStore;

export function useTvConnectStore<T>(selector: (state: ConnectStoreState) => T): T {
  return useStore(connectStore, selector);
}

let stompClient: StompConnectClient | null = null;
let connectGeneration = 0;
let myDeviceId: string | null = null;
let myDeviceName = 'Sonus TV';
let appStateSub: NativeEventSubscription | null = null;
let playerSub: (() => void) | null = null;
let syncTimer: ReturnType<typeof setInterval> | null = null;
let onNavigateToNowPlaying: (() => void) | null = null;

let pendingResumePosMs: number | null = null;
let pendingResumeAutoPlay = true;

export function consumePendingTvResume(): { positionMs: number; autoPlay: boolean } {
  const positionMs = pendingResumePosMs ?? 0;
  const autoPlay = pendingResumeAutoPlay;
  pendingResumePosMs = null;
  pendingResumeAutoPlay = true;
  return { positionMs, autoPlay };
}

async function getOrCreateTvDeviceId(): Promise<string> {
  if (myDeviceId) {
    return myDeviceId;
  }
  try {
    const existing = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim().length > 0) {
      myDeviceId = existing.trim();
      return myDeviceId;
    }
    const generated = generateDeviceUuid();
    await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    myDeviceId = generated;
    return generated;
  } catch {
    const fallback = generateDeviceUuid();
    myDeviceId = fallback;
    return fallback;
  }
}

async function buildTvStatePayload(
  overridePositionMs?: number
): Promise<ConnectStateUpdatePayload> {
  const s = tvPlayerStore.getState();
  let positionMs = overridePositionMs ?? s.positionMs;
  let durationMs = s.durationMs || s.currentTrack?.durationMs || 0;

  if (overridePositionMs === undefined) {
    try {
      const prog = await TrackPlayer.getProgress();
      if (Number.isFinite(prog.position) && prog.position >= 0) {
        positionMs = Math.round(prog.position * 1000);
      }
      if (Number.isFinite(prog.duration) && prog.duration > 0) {
        durationMs = Math.round(prog.duration * 1000);
      }
    } catch {
      // Fallback to store values
    }
  }

  return {
    queue: s.queue,
    currentIndex: s.currentIndex,
    currentTrackId: s.currentTrack?.id ?? null,
    currentTrack: s.currentTrack,
    positionMs: Math.max(0, Math.round(positionMs)),
    durationMs: Math.max(0, Math.round(durationMs)),
    isPlaying: s.isPlaying,
    volume: s.isMuted ? 0 : s.volume,
    repeatMode: s.repeatMode,
    shuffle: s.shuffle,
    autoplayEnabled: s.autoplayEnabled,
  };
}

export function publishTvState(overridePositionMs?: number): void {
  if (!stompClient || connectStore.getState().connectionStatus !== 'connected') {
    return;
  }
  if (connectStore.getState().isRemoteControlling) {
    return;
  }
  void buildTvStatePayload(overridePositionMs).then((payload) => {
    stompClient?.publishState(payload);
  });
}

async function handleIncomingCommand(cmd: ConnectCommandMessage): Promise<void> {
  if (myDeviceId && cmd.targetDeviceId && cmd.targetDeviceId !== myDeviceId) {
    return;
  }

  const payload = cmd.payload ?? {};
  const player = tvPlayerStore.getState();

  switch (cmd.action) {
    case 'PAUSE_LOCAL': {
      player.setIsPlaying(false);
      await TrackPlayer.pause().catch(() => {});
      if (typeof payload.newActiveDeviceId === 'string') {
        connectStore.getState().setActiveDeviceId(payload.newActiveDeviceId);
      }
      break;
    }

    case 'LOAD_STATE': {
      const queue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : [];
      const incomingTrack = (payload.currentTrack as Track | null) ?? null;
      const currentIdx = typeof payload.currentIndex === 'number' ? payload.currentIndex : 0;
      const positionMs =
        typeof payload.positionMs === 'number' ? Math.max(0, Math.round(payload.positionMs)) : 0;
      const shouldPlay = payload.isPlaying !== false;

      if (typeof payload.volume === 'number') {
        const clampedVol = Math.max(0, Math.min(1, payload.volume));
        player.setVolume(clampedVol);
        await TrackPlayer.setVolume(clampedVol).catch(() => {});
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

      if (myDeviceId) {
        connectStore.getState().setActiveDeviceId(myDeviceId);
      }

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
          Math.max(0, foundIdx >= 0 ? foundIdx : currentIdx),
          targetQueue.length - 1
        );
        const prevUrl = player.resolvedAudioUrl;
        pendingResumePosMs = positionMs;
        pendingResumeAutoPlay = shouldPlay;

        // Immediately switch TV UI to Full Screen Now Playing
        onNavigateToNowPlaying?.();

        await player.playQueue(targetQueue, safeIdx);
        const after = tvPlayerStore.getState();
        if (!shouldPlay) {
          after.setIsPlaying(false);
        }

        if (
          after.currentTrack &&
          after.resolvedAudioUrl &&
          after.resolvedAudioUrl === prevUrl &&
          pendingResumePosMs !== null
        ) {
          const { positionMs: resumePos, autoPlay } = consumePendingTvResume();
          await loadAndPlayTvTrack(
            after.currentTrack,
            after.resolvedAudioUrl,
            resumePos,
            autoPlay
          );
        }
      }

      publishTvState(positionMs);
      break;
    }

    case 'PLAY': {
      if (player.currentTrack) {
        player.setIsPlaying(true);
        await TrackPlayer.play().catch(() => {});
      }
      publishTvState();
      break;
    }

    case 'PAUSE': {
      player.setIsPlaying(false);
      await TrackPlayer.pause().catch(() => {});
      publishTvState();
      break;
    }

    case 'SEEK': {
      const posMs = typeof payload.positionMs === 'number' ? Math.max(0, payload.positionMs) : 0;
      player.setProgress(posMs);
      await TrackPlayer.seekTo(posMs / 1000).catch(() => {});
      publishTvState(posMs);
      break;
    }

    case 'NEXT': {
      await player.nextTrack(true);
      publishTvState(0);
      break;
    }

    case 'PREV': {
      await player.previousTrack();
      publishTvState(0);
      break;
    }

    case 'SET_VOLUME': {
      if (typeof payload.volume === 'number') {
        const clamped = Math.max(0, Math.min(1, payload.volume));
        player.setVolume(clamped);
        await TrackPlayer.setVolume(clamped).catch(() => {});
        publishTvState();
      }
      break;
    }

    case 'SET_QUEUE': {
      const queue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : [];
      const trackPayload = (payload.currentTrack as Track | undefined) ?? undefined;
      const trackId =
        typeof payload.currentTrackId === 'string'
          ? payload.currentTrackId
          : typeof payload.trackId === 'string'
            ? payload.trackId
            : trackPayload?.id ?? null;
      const posMs =
        typeof payload.positionMs === 'number' ? Math.max(0, Math.round(payload.positionMs)) : 0;
      const currentIdx = typeof payload.currentIndex === 'number' ? payload.currentIndex : 0;

      if (myDeviceId) {
        connectStore.getState().setActiveDeviceId(myDeviceId);
      }
      onNavigateToNowPlaying?.();

      if (queue.length > 0) {
        const safeIdx = Math.min(Math.max(0, currentIdx), queue.length - 1);
        pendingResumePosMs = posMs;
        pendingResumeAutoPlay = true;
        await player.playQueue(queue, safeIdx);
      } else {
        let track = trackPayload ?? null;
        if (!track && trackId) {
          track = await tvApiClient.getTrack(trackId).catch(() => null);
        }
        if (track) {
          pendingResumePosMs = posMs;
          pendingResumeAutoPlay = true;
          await player.playTrack(track);
        }
      }
      publishTvState(posMs);
      break;
    }

    default:
      break;
  }
}

export async function startTvSonusConnect(
  userId: string,
  username: string | undefined,
  navigateToNowPlaying: () => void
): Promise<void> {
  const myGen = ++connectGeneration;
  onNavigateToNowPlaying = navigateToNowPlaying;
  teardownTvConnect();

  const deviceId = await getOrCreateTvDeviceId();
  if (myGen !== connectGeneration) {
    return;
  }

  myDeviceName = username ? `Sonus TV (${username})` : 'Sonus TV';
  connectStore.getState().setIdentity(deviceId, myDeviceName, 'TV', 'android-tv');

  const client = new StompConnectClient(tvApiClient, {
    onStatusChange: (status) => {
      if (myGen !== connectGeneration) {
        return;
      }
      connectStore.getState().setConnectionStatus(status);
    },
    onInitialState: (response) => {
      if (myGen !== connectGeneration) {
        return;
      }
      connectStore.getState().applyConnectStateResponse(response);
    },
    onDevicesMessage: (message) => {
      if (myGen !== connectGeneration) {
        return;
      }
      connectStore.getState().applyDevicesMessage(message);
    },
    onSessionState: (session) => {
      if (myGen !== connectGeneration) {
        return;
      }
      connectStore.getState().applySessionState(session);
    },
    onCommand: (cmd) => {
      if (myGen !== connectGeneration) {
        return;
      }
      void handleIncomingCommand(cmd);
    },
  });

  stompClient = client;
  connectStore.getState().attachClient(client);
  client.start({
    deviceId,
    name: myDeviceName,
    type: 'TV',
    platform: 'android-tv',
  });

  appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      stompClient?.reconnectNow();
    }
  });

  playerSub = tvPlayerStore.subscribe((state, prev) => {
    if (connectStore.getState().isRemoteControlling) {
      return;
    }
    if (
      state.isPlaying !== prev.isPlaying ||
      state.currentTrack?.id !== prev.currentTrack?.id ||
      state.volume !== prev.volume ||
      state.isMuted !== prev.isMuted ||
      state.currentIndex !== prev.currentIndex ||
      state.queue.length !== prev.queue.length ||
      state.repeatMode !== prev.repeatMode ||
      state.shuffle !== prev.shuffle
    ) {
      publishTvState();
    }
  });

  syncTimer = setInterval(() => {
    if (
      !connectStore.getState().isRemoteControlling &&
      tvPlayerStore.getState().isPlaying &&
      tvPlayerStore.getState().currentTrack
    ) {
      publishTvState();
    }
  }, PERIODIC_SYNC_INTERVAL_MS);

  void userId;
}

function teardownTvConnect(): void {
  if (appStateSub) {
    appStateSub.remove();
    appStateSub = null;
  }
  if (playerSub) {
    playerSub();
    playerSub = null;
  }
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
  connectStore.getState().attachClient(null);
  stompClient?.stop();
  stompClient = null;
}

export function stopTvSonusConnect(): void {
  connectGeneration += 1;
  onNavigateToNowPlaying = null;
  teardownTvConnect();
  connectStore.getState().reset();
}

/**
 * Claims local playback on the TV when the user starts playing a track directly with the TV remote.
 */
export async function playQueueOnTv(tracks: Track[], startIndex = 0): Promise<void> {
  if (tracks.length === 0) {
    return;
  }
  const safeIdx = Math.min(Math.max(0, startIndex), tracks.length - 1);
  if (myDeviceId) {
    connectStore.getState().setActiveDeviceId(myDeviceId);
  }
  onNavigateToNowPlaying?.();
  await tvPlayerStore.getState().playQueue(tracks, safeIdx);
  publishTvState(0);
}
