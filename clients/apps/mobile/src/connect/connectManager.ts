import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform, type NativeEventSubscription } from 'react-native';
import TrackPlayer from 'react-native-track-player';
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
import { mobileApiClient, mobilePlayerStore } from '../lib/sonus';
import { loadAndPlayNativeTrack } from '../player/trackPlayerService';
import { MobileMdnsScanner } from './mdnsScanner';

const DEVICE_ID_STORAGE_KEY = 'sonus.mobile.connect.deviceId';
const TRUSTED_DEVICES_STORAGE_KEY = 'sonus.mobile.connect.trustedDevices';
const STATE_PUBLISH_INTERVAL_MS = 1000;

export const mobileConnectStore = createConnectStore();
export const mobileMdnsScanner = new MobileMdnsScanner();

export function useMobileConnectStore<T>(selector: (state: ConnectState) => T): T {
  return useStore(mobileConnectStore, selector);
}

let stompClient: StompConnectClient | null = null;
let selfDeviceId: string | null = null;
let selfDeviceName = Platform.OS === 'ios' ? 'Sonus iPhone' : 'Sonus Android';
let appStateSub: NativeEventSubscription | null = null;
let playerSub: (() => void) | null = null;
let publishTimer: ReturnType<typeof setInterval> | null = null;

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

async function getOrCreateDeviceId(): Promise<string> {
  if (selfDeviceId) {
    return selfDeviceId;
  }
  try {
    const existing = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim().length > 0) {
      selfDeviceId = existing.trim();
      return selfDeviceId;
    }
    const generated = `mobile-${Platform.OS}-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    selfDeviceId = generated;
    return generated;
  } catch {
    const fallback = `mobile-${Platform.OS}-${Date.now().toString(36)}`;
    selfDeviceId = fallback;
    return fallback;
  }
}

async function loadTrustedDeviceIds(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(TRUSTED_DEVICES_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function saveTrustedDeviceIds(ids: string[]): Promise<void> {
  try {
    await AsyncStorage.setItem(TRUSTED_DEVICES_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage errors
  }
}

async function buildLocalPlaybackSnapshot(
  isActive: boolean
): Promise<Omit<PlaybackStateSnapshot, 'deviceId'>> {
  const s = mobilePlayerStore.getState();
  let positionMs = s.positionMs;
  let durationMs = s.durationMs || s.currentTrack?.durationMs || 0;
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

  return {
    isActive,
    isPlaying: s.isPlaying,
    currentTrack: s.currentTrack,
    positionMs,
    durationMs,
    volume: s.isMuted ? 0 : s.volume,
    queue: s.queue,
    currentIndex: s.currentIndex,
    repeatMode: s.repeatMode,
    shuffle: s.shuffle,
    autoplayEnabled: s.autoplayEnabled,
    updatedAt: Date.now(),
  };
}

function publishLocalState(isActive?: boolean): void {
  if (!stompClient || mobileConnectStore.getState().connectionStatus !== 'connected') {
    return;
  }
  const activeFlag =
    isActive !== undefined
      ? isActive
      : !mobileConnectStore.getState().isRemoteMode() && mobilePlayerStore.getState().isPlaying;

  void buildLocalPlaybackSnapshot(activeFlag).then((snapshot) => {
    stompClient?.publishPlaybackState(snapshot);
  });
}

async function handleIncomingCommand(cmd: ConnectCommandMessage): Promise<void> {
  if (selfDeviceId && cmd.targetDeviceId && cmd.targetDeviceId !== selfDeviceId) {
    return;
  }

  const payload = cmd.payload ?? {};
  const player = mobilePlayerStore.getState();

  switch (cmd.action) {
    case 'TRANSFER_PLAYBACK': {
      const queue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : [];
      const track = (payload.currentTrack as Track | null) ?? null;
      const currentIndex =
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

      if (selfDeviceId) {
        mobileConnectStore.getState().setActiveDeviceId(selfDeviceId);
      }
      mobileConnectStore.getState().setActiveCastDevice(null);

      const targetQueue = queue.length > 0 ? queue : track ? [track] : [];
      if (targetQueue.length > 0) {
        const foundIdx = track ? targetQueue.findIndex((t) => t.id === track.id) : -1;
        const safeIdx = Math.min(
          Math.max(0, foundIdx >= 0 ? foundIdx : currentIndex),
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
      publishLocalState(shouldPlay);
      break;
    }

    case 'PLAY_TRACK': {
      const trackPayload = payload.track as Track | undefined;
      const trackId =
        typeof payload.trackId === 'string' ? payload.trackId : trackPayload?.id ?? null;
      const posMs =
        typeof payload.positionMs === 'number' ? Math.max(0, Math.round(payload.positionMs)) : 0;
      const incomingQueue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : null;

      if (selfDeviceId) {
        mobileConnectStore.getState().setActiveDeviceId(selfDeviceId);
      }

      let track: Track | null =
        trackPayload ??
        (trackId ? (player.queue.find((t) => t.id === trackId) ?? null) : null);
      if (!track && trackId) {
        track = await mobileApiClient.getTrack(trackId).catch(() => null);
      }
      if (!track) {
        break;
      }

      if (player.currentTrack?.id === track.id && player.resolvedAudioUrl) {
        if (posMs > 0) {
          await TrackPlayer.seekTo(posMs / 1000).catch(() => {});
        }
        player.setIsPlaying(true);
        await TrackPlayer.play().catch(() => {});
      } else {
        pendingLocalResumePositionMs = posMs;
        pendingLocalResumeAutoPlay = true;
        if (incomingQueue && incomingQueue.length > 0) {
          const idx = Math.max(0, incomingQueue.findIndex((t) => t.id === track!.id));
          await player.playQueue(incomingQueue, idx);
        } else {
          await player.playTrack(track);
        }
      }
      publishLocalState(true);
      break;
    }

    case 'PAUSE': {
      player.setIsPlaying(false);
      await TrackPlayer.pause().catch(() => {});
      if (
        payload.reason === 'TRANSFERRED_TO_ANOTHER_DEVICE' &&
        typeof payload.newActiveDeviceId === 'string'
      ) {
        mobileConnectStore.getState().setActiveDeviceId(payload.newActiveDeviceId);
      }
      publishLocalState(false);
      break;
    }

    case 'RESUME': {
      if (player.currentTrack) {
        player.setIsPlaying(true);
        await TrackPlayer.play().catch(() => {});
      }
      publishLocalState(true);
      break;
    }

    case 'SEEK': {
      const posMs = typeof payload.positionMs === 'number' ? Math.max(0, payload.positionMs) : 0;
      player.setProgress(posMs);
      await TrackPlayer.seekTo(posMs / 1000).catch(() => {});
      publishLocalState(true);
      break;
    }

    case 'NEXT': {
      await player.nextTrack(true);
      publishLocalState(true);
      break;
    }

    case 'PREV': {
      await player.previousTrack();
      publishLocalState(true);
      break;
    }

    case 'SET_VOLUME': {
      if (typeof payload.volume === 'number') {
        const clamped = Math.max(0, Math.min(1, payload.volume));
        player.setVolume(clamped);
        await TrackPlayer.setVolume(clamped).catch(() => {});
        publishLocalState(true);
      }
      break;
    }

    case 'SYNC_QUEUE': {
      if (Array.isArray(payload.queue)) {
        const queue = payload.queue as Track[];
        const currentIndex =
          typeof payload.currentIndex === 'number'
            ? Math.min(Math.max(0, Math.floor(payload.currentIndex)), Math.max(0, queue.length - 1))
            : 0;
        mobilePlayerStore.setState({ queue, currentIndex });
      }
      break;
    }

    default:
      break;
  }
}

export async function startSonusConnect(userId: string, username?: string): Promise<void> {
  stopSonusConnect();

  const deviceId = await getOrCreateDeviceId();
  selfDeviceName = username
    ? `Telefon (${username})`
    : Platform.OS === 'ios'
      ? 'Sonus iPhone'
      : 'Sonus Android';

  mobileConnectStore.getState().setSelfIdentity(deviceId, selfDeviceName, 'SONUS_MOBILE');

  const trustedDeviceIds = await loadTrustedDeviceIds();

  const client = new StompConnectClient(mobileApiClient, {
    onStatusChange: (status) => {
      mobileConnectStore.getState().setConnectionStatus(status);
    },
    onDevicesSnapshot: (snapshot) => {
      if (snapshot.trustedDeviceIds?.length) {
        void saveTrustedDeviceIds(snapshot.trustedDeviceIds);
      }
      mobileConnectStore.getState().applySessionSnapshot(snapshot);
    },
    onCommand: (cmd) => {
      void handleIncomingCommand(cmd);
    },
    onPlaybackState: (state) => {
      mobileConnectStore.getState().applyRemotePlaybackState(state);
    },
  });

  stompClient = client;
  client.start({
    deviceId,
    deviceName: selfDeviceName,
    type: 'SONUS_MOBILE',
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    capabilities: ['audio', 'cast'],
    trustedDeviceIds,
  });

  // Start local Google Cast mDNS discovery (ready for Krok 4 native casting)
  mobileMdnsScanner.start({
    onDeviceFound: (device) => {
      mobileConnectStore.getState().upsertLocalCastDevice(device);
    },
    onDeviceRemoved: (id) => {
      mobileConnectStore.getState().removeLocalCastDevice(id);
    },
  });

  // Reconnect immediately when returning from screen sleep / background
  appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      stompClient?.reconnectNow();
    }
  });

  // Publish state immediately on local playback changes
  playerSub = mobilePlayerStore.subscribe((state, prev) => {
    if (mobileConnectStore.getState().isRemoteMode()) {
      return;
    }
    if (
      state.isPlaying !== prev.isPlaying ||
      state.currentTrack?.id !== prev.currentTrack?.id ||
      state.volume !== prev.volume ||
      state.isMuted !== prev.isMuted ||
      state.currentIndex !== prev.currentIndex
    ) {
      publishLocalState(state.isPlaying);
    }
  });

  // Publish live position every 1s while playing locally
  publishTimer = setInterval(() => {
    if (
      !mobileConnectStore.getState().isRemoteMode() &&
      mobilePlayerStore.getState().isPlaying &&
      mobilePlayerStore.getState().currentTrack
    ) {
      publishLocalState(true);
    }
  }, STATE_PUBLISH_INTERVAL_MS);

  void userId;
}

export function stopSonusConnect(): void {
  if (appStateSub) {
    appStateSub.remove();
    appStateSub = null;
  }
  if (playerSub) {
    playerSub();
    playerSub = null;
  }
  if (publishTimer) {
    clearInterval(publishTimer);
    publishTimer = null;
  }
  mobileMdnsScanner.stop();
  stompClient?.stop();
  stompClient = null;
  mobileConnectStore.getState().reset();
}

export function refreshAllDevices(): void {
  stompClient?.reconnectNow();
  if (mobileMdnsScanner.isNativeAvailable()) {
    mobileMdnsScanner.start({
      onDeviceFound: (device) => {
        mobileConnectStore.getState().upsertLocalCastDevice(device);
      },
      onDeviceRemoved: (id) => {
        mobileConnectStore.getState().removeLocalCastDevice(id);
      },
    });
  }
}

export function sendRemoteCommand(
  action: ConnectCommandAction,
  payload: Record<string, unknown> = {}
): void {
  const state = mobileConnectStore.getState();
  const targetId = state.activeDeviceId;
  if (targetId && targetId !== state.selfDeviceId) {
    stompClient?.sendCommand(targetId, action, payload);
  }
}

/**
 * Switches playback back to this phone seamlessly at the exact remote positionMs.
 */
export async function handoffBackToPhone(): Promise<void> {
  const state = mobileConnectStore.getState();
  const remote = state.remotePlaybackState;
  const prevTargetId = state.activeDeviceId;

  if (prevTargetId && prevTargetId !== state.selfDeviceId) {
    stompClient?.sendCommand(prevTargetId, 'PAUSE', {
      reason: 'TRANSFERRED_TO_ANOTHER_DEVICE',
      newActiveDeviceId: state.selfDeviceId,
    });
  }

  mobileConnectStore.getState().setActiveCastDevice(null);
  if (state.selfDeviceId) {
    mobileConnectStore.getState().setActiveDeviceId(state.selfDeviceId);
  }

  if (!remote || !remote.currentTrack) {
    publishLocalState(false);
    return;
  }

  const targetTrack = remote.currentTrack;
  const targetQueue = remote.queue.length > 0 ? remote.queue : [targetTrack];
  const foundIdx = targetQueue.findIndex((t) => t.id === targetTrack.id);
  const startIdx = foundIdx >= 0 ? foundIdx : 0;

  pendingLocalResumePositionMs = Math.max(0, Math.round(remote.positionMs || 0));
  pendingLocalResumeAutoPlay = Boolean(remote.isPlaying);

  await mobilePlayerStore.getState().playQueue(targetQueue, startIdx);
  if (!remote.isPlaying) {
    mobilePlayerStore.getState().setIsPlaying(false);
  }
  publishLocalState(Boolean(remote.isPlaying));
}

/**
 * Selects any device from the unified "Odtwarzaj na" list.
 * Transfers playback seamlessly with exact positionMs and pauses local audio immediately.
 */
export async function selectConnectDevice(device: ConnectDevice): Promise<void> {
  const state = mobileConnectStore.getState();
  if (device.isCurrentDevice || device.deviceId === state.selfDeviceId) {
    await handoffBackToPhone();
    return;
  }

  // Native TV Cast (Chromecast / DLNA) on Mobile will be connected in Krok 4
  if (device.type === 'CHROMECAST' || device.type === 'DLNA') {
    mobileConnectStore
      .getState()
      .setNotice('Bezpośrednie przesyłanie na TV z telefonu zostanie uruchomione w kolejnym etapie.');
    return;
  }

  // Transfer playback to another Sonus device (e.g. Desktop)
  const localPlayer = mobilePlayerStore.getState();
  const snapshot = await buildLocalPlaybackSnapshot(true);

  localPlayer.setIsPlaying(false);
  await TrackPlayer.pause().catch(() => {});

  mobileConnectStore.getState().setActiveDeviceId(device.deviceId);
  stompClient?.transferPlayback(device.deviceId, snapshot);
}

/**
 * Plays a track either locally or on the active remote Sonus device.
 */
export async function playTrackSmart(
  track: Track,
  queue?: Track[],
  startIndex?: number
): Promise<void> {
  if (mobileConnectStore.getState().isRemoteMode()) {
    const targetQueue = queue && queue.length > 0 ? queue : [track];
    const idx =
      typeof startIndex === 'number' && startIndex >= 0
        ? startIndex
        : Math.max(0, targetQueue.findIndex((t) => t.id === track.id));
    sendRemoteCommand('SYNC_QUEUE', { queue: targetQueue, currentIndex: idx });
    sendRemoteCommand('PLAY_TRACK', {
      trackId: track.id,
      positionMs: 0,
      track,
      queue: targetQueue,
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
 * Plays a queue either locally or on the active remote Sonus device.
 */
export async function playQueueSmart(
  tracks: Track[],
  startIndex = 0
): Promise<void> {
  if (tracks.length === 0) {
    return;
  }
  const safeIdx = Math.min(Math.max(0, startIndex), tracks.length - 1);
  if (mobileConnectStore.getState().isRemoteMode()) {
    const target = tracks[safeIdx];
    sendRemoteCommand('SYNC_QUEUE', { queue: tracks, currentIndex: safeIdx });
    sendRemoteCommand('PLAY_TRACK', {
      trackId: target.id,
      positionMs: 0,
      track: target,
      queue: tracks,
    });
    return;
  }
  await mobilePlayerStore.getState().playQueue(tracks, safeIdx);
}
