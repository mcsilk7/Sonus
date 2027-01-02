import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform, type NativeEventSubscription } from 'react-native';
import TrackPlayer from 'react-native-track-player';
import {
  computeInterpolatedPositionMs,
  connectStore,
  generateDeviceUuid,
  StompConnectClient,
  type ConnectCommandAction,
  type ConnectCommandMessage,
  type ConnectDevice,
  type ConnectStateUpdatePayload,
  type ConnectStoreState,
  type ImportJobResponse,
  type RepeatMode,
  type Track,
} from '@sonus/shared';
import { useStore } from 'zustand';
import { mobileApiClient, mobilePlayerStore } from '../lib/sonus';
import { loadAndPlayNativeTrack } from '../player/trackPlayerService';

const DEVICE_ID_STORAGE_KEY = 'sonus.mobile.connect.deviceId.v2';
const PERIODIC_SYNC_INTERVAL_MS = 10_000;

export const mobileConnectStore = connectStore;

export function useConnectStore<T>(selector: (state: ConnectStoreState) => T): T {
  return useStore(connectStore, selector);
}

export const useMobileConnectStore = useConnectStore;

let stompClient: StompConnectClient | null = null;
const importUpdateListeners = new Set<(job: ImportJobResponse) => void>();

export function subscribeImportUpdates(
  listener: (job: ImportJobResponse) => void
): () => void {
  importUpdateListeners.add(listener);
  return () => {
    importUpdateListeners.delete(listener);
  };
}
let connectGeneration = 0;
let lastStartedUserId: string | null = null;
let lastStartedUsername: string | undefined;
let myDeviceId: string | null = null;
let myDeviceName = Platform.OS === 'ios' ? 'Sonus iPhone' : 'Sonus Android';
let appStateSub: NativeEventSubscription | null = null;
let playerSub: (() => void) | null = null;
let syncTimer: ReturnType<typeof setInterval> | null = null;

let pendingLocalResumePositionMs: number | null = null;
let pendingLocalResumeAutoPlay = true;

export function consumePendingLocalResume(): {
  positionMs: number;
  autoPlay: boolean;
} {
  const positionMs = pendingLocalResumePositionMs ?? 0;
  const autoPlay = pendingLocalResumeAutoPlay;
  pendingLocalResumePositionMs = null;
  pendingLocalResumeAutoPlay = true;
  return { positionMs, autoPlay };
}

/**
 * Smoothly interpolates remote playback positionMs on a 250ms local timer
 * between 10s sync updates from the active player (zero network spam).
 */
export function useInterpolatedRemotePositionMs(): number {
  const isRemote = useConnectStore((s) => s.isRemoteControlling);
  const remoteState = useConnectStore((s) => s.remoteState);
  const [posMs, setPosMs] = useState(0);

  useEffect(() => {
    if (!isRemote || !remoteState) {
      setPosMs(0);
      return;
    }
    setPosMs(computeInterpolatedPositionMs(remoteState));
    if (!remoteState.isPlaying) {
      return;
    }
    const timer = setInterval(() => {
      setPosMs(computeInterpolatedPositionMs(remoteState));
    }, 250);
    return () => clearInterval(timer);
  }, [isRemote, remoteState]);

  return posMs;
}

async function getOrCreateDeviceId(): Promise<string> {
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

async function buildLocalStatePayload(
  overridePositionMs?: number
): Promise<ConnectStateUpdatePayload> {
  const s = mobilePlayerStore.getState();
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

function publishLocalState(overridePositionMs?: number): void {
  if (!stompClient || connectStore.getState().connectionStatus !== 'connected') {
    return;
  }
  if (connectStore.getState().isRemoteControlling) {
    return;
  }
  void buildLocalStatePayload(overridePositionMs).then((payload) => {
    stompClient?.publishState(payload);
  });
}

export function publishLocalSeek(positionMs: number): void {
  publishLocalState(positionMs);
}

async function handleIncomingCommand(cmd: ConnectCommandMessage): Promise<void> {
  if (myDeviceId && cmd.targetDeviceId && cmd.targetDeviceId !== myDeviceId) {
    return;
  }

  const payload = cmd.payload ?? {};
  const player = mobilePlayerStore.getState();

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
      const currentIdx =
        typeof payload.currentIndex === 'number' ? payload.currentIndex : 0;
      const positionMs =
        typeof payload.positionMs === 'number' ? Math.max(0, Math.round(payload.positionMs)) : 0;
      const shouldPlay = payload.isPlaying !== false;

      if (typeof payload.volume === 'number') {
        const clampedVol = Math.max(0, Math.min(1, payload.volume));
        player.setVolume(clampedVol);
        await TrackPlayer.setVolume(clampedVol).catch(() => {});
      }
      if (typeof payload.repeatMode === 'string') {
        mobilePlayerStore.setState({ repeatMode: payload.repeatMode as RepeatMode });
      }
      if (typeof payload.shuffle === 'boolean') {
        mobilePlayerStore.setState({ shuffle: payload.shuffle });
      }
      if (typeof payload.autoplayEnabled === 'boolean') {
        mobilePlayerStore.setState({ autoplayEnabled: payload.autoplayEnabled });
      }

      if (myDeviceId) {
        connectStore.getState().setActiveDeviceId(myDeviceId);
      }

      let resolvedTrack = incomingTrack;
      if (!resolvedTrack && typeof payload.currentTrackId === 'string') {
        resolvedTrack =
          queue.find((t) => t.id === payload.currentTrackId) ??
          (await mobileApiClient.getTrack(payload.currentTrackId).catch(() => null));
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
        pendingLocalResumePositionMs = positionMs;
        pendingLocalResumeAutoPlay = shouldPlay;

        await player.playQueue(targetQueue, safeIdx);
        const after = mobilePlayerStore.getState();
        if (!shouldPlay) {
          after.setIsPlaying(false);
        }

        if (
          after.currentTrack &&
          after.resolvedAudioUrl &&
          after.resolvedAudioUrl === prevUrl &&
          pendingLocalResumePositionMs !== null
        ) {
          const { positionMs: resumePos, autoPlay } = consumePendingLocalResume();
          await loadAndPlayNativeTrack(
            after.currentTrack,
            after.resolvedAudioUrl,
            resumePos,
            autoPlay
          );
        }
      }

      publishLocalState(positionMs);
      break;
    }

    case 'PLAY': {
      if (player.currentTrack) {
        player.setIsPlaying(true);
        await TrackPlayer.play().catch(() => {});
      }
      publishLocalState();
      break;
    }

    case 'PAUSE': {
      player.setIsPlaying(false);
      await TrackPlayer.pause().catch(() => {});
      publishLocalState();
      break;
    }

    case 'SEEK': {
      const posMs = typeof payload.positionMs === 'number' ? Math.max(0, payload.positionMs) : 0;
      player.setProgress(posMs);
      await TrackPlayer.seekTo(posMs / 1000).catch(() => {});
      publishLocalState(posMs);
      break;
    }

    case 'NEXT': {
      await player.nextTrack(true);
      publishLocalState(0);
      break;
    }

    case 'PREV': {
      await player.previousTrack();
      publishLocalState(0);
      break;
    }

    case 'SET_VOLUME': {
      if (typeof payload.volume === 'number') {
        const clamped = Math.max(0, Math.min(1, payload.volume));
        player.setVolume(clamped);
        await TrackPlayer.setVolume(clamped).catch(() => {});
        publishLocalState();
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

      if (queue.length > 0) {
        const safeIdx = Math.min(Math.max(0, currentIdx), queue.length - 1);
        pendingLocalResumePositionMs = posMs;
        pendingLocalResumeAutoPlay = true;
        await player.playQueue(queue, safeIdx);
      } else {
        let track = trackPayload ?? null;
        if (!track && trackId) {
          track = await mobileApiClient.getTrack(trackId).catch(() => null);
        }
        if (track) {
          pendingLocalResumePositionMs = posMs;
          pendingLocalResumeAutoPlay = true;
          await player.playTrack(track);
        }
      }
      publishLocalState(posMs);
      break;
    }

    default:
      break;
  }
}

export async function startSonusConnect(userId: string, username?: string): Promise<void> {
  const myGen = ++connectGeneration;
  lastStartedUserId = userId;
  lastStartedUsername = username;
  teardownConnectResources();

  const deviceId = await getOrCreateDeviceId();
  if (myGen !== connectGeneration) {
    return;
  }

  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  myDeviceName = username
    ? `Telefon (${username})`
    : Platform.OS === 'ios'
      ? 'Sonus iPhone'
      : 'Sonus Android';

  connectStore.getState().setIdentity(deviceId, myDeviceName, 'MOBILE', platform);

  const client = new StompConnectClient(mobileApiClient, {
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
    onImportUpdate: (job) => {
      if (myGen !== connectGeneration) {
        return;
      }
      for (const listener of importUpdateListeners) {
        try {
          listener(job);
        } catch {
          // Ignore listener errors
        }
      }
    },
  });

  stompClient = client;
  connectStore.getState().attachClient(client);
  client.start({
    deviceId,
    name: myDeviceName,
    type: 'MOBILE',
    platform,
  });

  // Reconnect immediately when returning from screen sleep / Wi-Fi <-> LTE switch
  appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      stompClient?.reconnectNow();
    }
  });

  // Publish state immediately on local playback changes
  playerSub = mobilePlayerStore.subscribe((state, prev) => {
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
      publishLocalState();
    }
  });

  // Periodic 10s sync while playing locally (remotes interpolate smoothly in between)
  syncTimer = setInterval(() => {
    if (
      !connectStore.getState().isRemoteControlling &&
      mobilePlayerStore.getState().isPlaying &&
      mobilePlayerStore.getState().currentTrack
    ) {
      publishLocalState();
    }
  }, PERIODIC_SYNC_INTERVAL_MS);

  void userId;
}

function teardownConnectResources(): void {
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

export function stopSonusConnect(): void {
  connectGeneration += 1;
  lastStartedUserId = null;
  lastStartedUsername = undefined;
  teardownConnectResources();
  connectStore.getState().reset();
}

export function refreshAllDevices(): void {
  if (stompClient) {
    stompClient.refreshState();
  } else if (lastStartedUserId) {
    void startSonusConnect(lastStartedUserId, lastStartedUsername);
  }
}

export function sendRemoteCommand(
  action: ConnectCommandAction,
  payload: Record<string, unknown> = {}
): void {
  connectStore.getState().sendCommand(action, payload);
}

/**
 * Transfers playback back to this phone at the exact active positionMs via Cloud Session Hub.
 */
export async function handoffBackToPhone(): Promise<void> {
  const deviceId = myDeviceId ?? (await getOrCreateDeviceId());
  const sent = connectStore.getState().transferPlayback(deviceId);
  if (!sent) {
    connectStore.getState().setActiveDeviceId(deviceId);
  }
}

/**
 * Selects any device from the "Odtwarzaj na" modal and transfers playback via STOMP Cloud Hub.
 */
export async function selectConnectDevice(device: ConnectDevice): Promise<void> {
  const state = connectStore.getState();
  if (device.isCurrentDevice || device.deviceId === state.myDeviceId) {
    await handoffBackToPhone();
    return;
  }

  const localPlayer = mobilePlayerStore.getState();
  const wasLocalOwner = !state.isRemoteControlling;
  const snapshot =
    wasLocalOwner && localPlayer.currentTrack
      ? { ...(await buildLocalStatePayload()), isPlaying: true }
      : null;

  localPlayer.setIsPlaying(false);
  await TrackPlayer.pause().catch(() => {});

  connectStore.getState().transferPlayback(device.deviceId, snapshot);
}

/**
 * Plays a track either locally (if active device) or on the active remote device via STOMP.
 */
export async function playTrackSmart(
  track: Track,
  queue?: Track[],
  startIndex?: number
): Promise<void> {
  if (connectStore.getState().isRemoteControlling) {
    const targetQueue = queue && queue.length > 0 ? queue : [track];
    const idx =
      typeof startIndex === 'number' && startIndex >= 0
        ? startIndex
        : Math.max(0, targetQueue.findIndex((t) => t.id === track.id));
    sendRemoteCommand('SET_QUEUE', {
      queue: targetQueue,
      currentIndex: idx,
      currentTrackId: track.id,
      currentTrack: track,
      positionMs: 0,
      isPlaying: true,
    });
    return;
  }
  if (queue && queue.length > 0 && typeof startIndex === 'number' && startIndex >= 0) {
    await mobilePlayerStore.getState().playQueue(queue, startIndex);
    return;
  }
  await mobilePlayerStore.getState().playTrack(track, queue);
}

/**
 * Plays a queue either locally or on the active remote device via STOMP.
 */
export async function playQueueSmart(
  tracks: Track[],
  startIndex = 0
): Promise<void> {
  if (tracks.length === 0) {
    return;
  }
  const safeIdx = Math.min(Math.max(0, startIndex), tracks.length - 1);
  if (connectStore.getState().isRemoteControlling) {
    const target = tracks[safeIdx];
    sendRemoteCommand('SET_QUEUE', {
      queue: tracks,
      currentIndex: safeIdx,
      currentTrackId: target.id,
      currentTrack: target,
      positionMs: 0,
      isPlaying: true,
    });
    return;
  }
  await mobilePlayerStore.getState().playQueue(tracks, safeIdx);
}
