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
import { MobileDlnaController } from './dlnaController';
import {
  MobileGoogleCastBridge,
  type MobileCastMediaPayload,
  type MobileTvPlaybackUpdate,
} from './googleCastBridge';
import { MobileMdnsScanner } from './mdnsScanner';

const DEVICE_ID_STORAGE_KEY = 'sonus.mobile.connect.deviceId';
const TRUSTED_DEVICES_STORAGE_KEY = 'sonus.mobile.connect.trustedDevices';
const STATE_PUBLISH_INTERVAL_MS = 1000;

export const mobileConnectStore = createConnectStore();
export const mobileMdnsScanner = new MobileMdnsScanner();
export const mobileGoogleCastBridge = new MobileGoogleCastBridge();
export const mobileDlnaController = new MobileDlnaController();

export function useMobileConnectStore<T>(selector: (state: ConnectState) => T): T {
  return useStore(mobileConnectStore, selector);
}

let stompClient: StompConnectClient | null = null;
let connectGeneration = 0;
let lastStartedUserId: string | null = null;
let lastStartedUsername: string | undefined;
let selfDeviceId: string | null = null;
let selfDeviceName = Platform.OS === 'ios' ? 'Sonus iPhone' : 'Sonus Android';
let appStateSub: NativeEventSubscription | null = null;
let playerSub: (() => void) | null = null;
let publishTimer: ReturnType<typeof setInterval> | null = null;

// Separate caches so Google Cast SDK, mDNS Chromecast, and DLNA SSDP merge cleanly without duplicates
let googleCastDevices: ConnectDevice[] = [];
let mdnsCastDevices: ConnectDevice[] = [];
let dlnaDevices: ConnectDevice[] = [];

let lastCastDispatch: { deviceId: string; trackId: string; at: number } | null = null;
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

function syncMergedLocalCastDevices(): void {
  const merged: ConnectDevice[] = [];
  const seenHosts = new Set<string>();
  const seenNames = new Set<string>();

  // 1. Native Google Cast SDK devices take precedence over raw mDNS entries
  for (const dev of googleCastDevices) {
    merged.push(dev);
    if (dev.host) {
      seenHosts.add(`cc:${dev.host}`);
    }
    seenNames.add(`cc:${dev.deviceName.toLowerCase()}`);
  }

  // 2. mDNS Chromecast fallback entries (when Cast SDK hasn't reported the device yet)
  for (const dev of mdnsCastDevices) {
    const hostKey = dev.host ? `cc:${dev.host}` : null;
    const nameKey = `cc:${dev.deviceName.toLowerCase()}`;
    if ((hostKey && seenHosts.has(hostKey)) || seenNames.has(nameKey)) {
      continue;
    }
    merged.push(dev);
  }

  // 3. DLNA / UPnP Smart TVs (Samsung, LG, Sony, etc.)
  for (const dev of dlnaDevices) {
    merged.push(dev);
  }

  mobileConnectStore.getState().setLocalCastDevices(merged);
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

function applyTvPlaybackUpdate(update: MobileTvPlaybackUpdate): void {
  const activeTv = mobileConnectStore.getState().activeCastDevice;
  if (!activeTv) {
    return;
  }
  const local = mobilePlayerStore.getState();
  mobileConnectStore.getState().applyRemotePlaybackState({
    deviceId: activeTv.deviceId,
    isActive: true,
    isPlaying: update.isPlaying,
    currentTrack: local.currentTrack,
    positionMs: update.positionMs,
    durationMs: update.durationMs || local.durationMs || local.currentTrack?.durationMs || 0,
    volume: update.volume,
    queue: local.queue,
    currentIndex: local.currentIndex,
    repeatMode: local.repeatMode,
    shuffle: local.shuffle,
    autoplayEnabled: local.autoplayEnabled,
    updatedAt: Date.now(),
  });
}

async function resolveCastMediaForTrack(
  track: Track,
  positionMs: number
): Promise<MobileCastMediaPayload> {
  let castUrl: string;
  let title = track.title;
  let artist = track.artist;
  let coverUrl: string | null = track.coverUrl ?? null;
  let mimeType: string | null = 'audio/mpeg';
  let durationMs = track.durationMs ?? 0;
  let authToken: string | null = null;

  try {
    const castInfo = await mobileApiClient.createCastUrl(track.id, 'mp3');
    castUrl = castInfo.castUrl;
    title = castInfo.title;
    artist = castInfo.artist;
    coverUrl = castInfo.coverUrl;
    mimeType = castInfo.mimeType;
    durationMs = castInfo.durationMs || durationMs;
  } catch {
    // Fallback if server hasn't deployed /cast-url yet
    const playback = await mobileApiClient.resolvePlayback(track.id);
    castUrl = mobileApiClient.resolveAudioSourceUrl(playback);
    mimeType = playback.mimeType || 'audio/mpeg';
    if (playback.mode !== 'PRESIGNED_URL') {
      const tokens = await mobileApiClient.getStoredTokens();
      authToken = tokens?.accessToken ?? null;
    }
  }

  return {
    url: castUrl,
    title,
    artist,
    album: track.album ?? null,
    coverUrl,
    mimeType,
    durationMs,
    positionMs,
    authToken,
  };
}

async function castTrackToTv(
  device: ConnectDevice,
  track: Track,
  positionMs: number,
  allowDuplicate = false
): Promise<void> {
  const now = Date.now();
  if (
    !allowDuplicate &&
    lastCastDispatch &&
    lastCastDispatch.deviceId === device.deviceId &&
    lastCastDispatch.trackId === track.id &&
    now - lastCastDispatch.at < 1500
  ) {
    return;
  }
  lastCastDispatch = { deviceId: device.deviceId, trackId: track.id, at: now };

  // Pause local TrackPlayer immediately so only the TV plays
  mobilePlayerStore.getState().setIsPlaying(false);
  await TrackPlayer.pause().catch(() => {});

  const media = await resolveCastMediaForTrack(track, positionMs);

  // Stop any previous TV session of a different protocol
  const prevCast = mobileConnectStore.getState().activeCastDevice;
  if (prevCast && prevCast.deviceId !== device.deviceId) {
    if (prevCast.type === 'CHROMECAST') {
      await mobileGoogleCastBridge.stopCasting();
    } else if (prevCast.type === 'DLNA') {
      await mobileDlnaController.stop();
    }
  }

  if (device.type === 'CHROMECAST') {
    await mobileGoogleCastBridge.castToDevice(device, media);
  } else if (device.type === 'DLNA') {
    await mobileDlnaController.castToDevice(device.deviceId, media);
  }

  mobileConnectStore.getState().setActiveCastDevice(device);
  applyTvPlaybackUpdate({
    isPlaying: true,
    positionMs,
    durationMs: media.durationMs ?? track.durationMs ?? 0,
    volume: mobileConnectStore.getState().remotePlaybackState?.volume ?? 0.85,
  });
}

async function handleTvTrackEnded(): Promise<void> {
  const activeTv = mobileConnectStore.getState().activeCastDevice;
  if (!activeTv) {
    return;
  }
  const beforeTrack = mobilePlayerStore.getState().currentTrack;
  const repeat = mobilePlayerStore.getState().repeatMode;

  if (repeat === 'ONE' && beforeTrack) {
    await castTrackToTv(activeTv, beforeTrack, 0, true).catch(() => {});
    return;
  }

  await mobilePlayerStore.getState().handleTrackEnded();
  const after = mobilePlayerStore.getState();
  // Keep local TrackPlayer paused while TV plays the next track
  after.setIsPlaying(false);
  await TrackPlayer.pause().catch(() => {});

  if (after.currentTrack && after.currentTrack.id !== beforeTrack?.id) {
    await castTrackToTv(activeTv, after.currentTrack, 0).catch(() => {});
  } else if (after.currentTrack && repeat === 'ALL') {
    await castTrackToTv(activeTv, after.currentTrack, 0, true).catch(() => {});
  }
}

async function handleIncomingCommand(cmd: ConnectCommandMessage): Promise<void> {
  if (selfDeviceId && cmd.targetDeviceId && cmd.targetDeviceId !== selfDeviceId) {
    return;
  }

  const payload = cmd.payload ?? {};
  const player = mobilePlayerStore.getState();

  switch (cmd.action) {
    case 'TRANSFER_PLAYBACK': {
      // Stop any active local TV cast before taking playback on this phone
      const prevCast = mobileConnectStore.getState().activeCastDevice;
      if (prevCast) {
        if (prevCast.type === 'CHROMECAST') {
          await mobileGoogleCastBridge.stopCasting();
        } else if (prevCast.type === 'DLNA') {
          await mobileDlnaController.stop();
        }
        mobileConnectStore.getState().setActiveCastDevice(null);
      }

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
  const myGen = ++connectGeneration;
  lastStartedUserId = userId;
  lastStartedUsername = username;
  teardownConnectResources();

  const deviceId = await getOrCreateDeviceId();
  if (myGen !== connectGeneration) {
    return;
  }

  selfDeviceName = username
    ? `Telefon (${username})`
    : Platform.OS === 'ios'
      ? 'Sonus iPhone'
      : 'Sonus Android';

  mobileConnectStore.getState().setSelfIdentity(deviceId, selfDeviceName, 'SONUS_MOBILE');

  const trustedDeviceIds = await loadTrustedDeviceIds();
  if (myGen !== connectGeneration) {
    return;
  }

  // 1. Spring WebSocket (STOMP) for Sonus <-> Sonus
  const client = new StompConnectClient(mobileApiClient, {
    onStatusChange: (status) => {
      if (myGen !== connectGeneration) {
        return;
      }
      mobileConnectStore.getState().setConnectionStatus(status);
    },
    onDevicesSnapshot: (snapshot) => {
      if (myGen !== connectGeneration) {
        return;
      }
      if (snapshot.trustedDeviceIds?.length) {
        void saveTrustedDeviceIds(snapshot.trustedDeviceIds);
      }
      mobileConnectStore.getState().applySessionSnapshot(snapshot);
    },
    onCommand: (cmd) => {
      if (myGen !== connectGeneration) {
        return;
      }
      void handleIncomingCommand(cmd);
    },
    onPlaybackState: (state) => {
      if (myGen !== connectGeneration) {
        return;
      }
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

  // 2. Native Google Cast SDK (Chromecast / Android TV / Google TV / Nest speakers)
  try {
    mobileGoogleCastBridge.start({
      onDevicesUpdated: (devices) => {
        googleCastDevices = devices;
        syncMergedLocalCastDevices();
      },
      onSessionConnected: (device) => {
        mobileConnectStore.getState().setActiveCastDevice(device);
      },
      onSessionDisconnected: () => {
        if (mobileConnectStore.getState().activeCastDevice?.type === 'CHROMECAST') {
          mobileConnectStore.getState().setActiveCastDevice(null);
        }
      },
      onPlaybackUpdate: (update) => {
        applyTvPlaybackUpdate(update);
      },
      onTrackEnded: () => {
        void handleTvTrackEnded();
      },
    });
  } catch {
    // Non-fatal if Google Cast native bridge is unavailable
  }

  // 3. Local mDNS `_googlecast._tcp` fallback scanner
  try {
    mobileMdnsScanner.start({
      onDeviceFound: (device) => {
        const idx = mdnsCastDevices.findIndex((d) => d.deviceId === device.deviceId);
        if (idx >= 0) {
          mdnsCastDevices[idx] = device;
        } else {
          mdnsCastDevices = [...mdnsCastDevices, device];
        }
        syncMergedLocalCastDevices();
      },
      onDeviceRemoved: (id) => {
        mdnsCastDevices = mdnsCastDevices.filter((d) => d.deviceId !== id);
        syncMergedLocalCastDevices();
      },
    });
  } catch {
    // Non-fatal if Zeroconf NSD is unavailable
  }

  // 4. Native DLNA / UPnP (SSDP + AVTransport SOAP) for Samsung / LG / Sony Smart TVs
  try {
    mobileDlnaController.start({
      onDevicesUpdated: (devices) => {
        dlnaDevices = devices;
        syncMergedLocalCastDevices();
      },
      onPlaybackUpdate: (update) => {
        applyTvPlaybackUpdate(update);
      },
      onTrackEnded: () => {
        void handleTvTrackEnded();
      },
    });
  } catch {
    // Non-fatal if DLNA native bridge is unavailable
  }

  // Reconnect immediately when returning from screen sleep / background
  appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      stompClient?.reconnectNow();
      void mobileDlnaController.scanOnce();
      mobileGoogleCastBridge.refreshDiscovery();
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

function teardownConnectResources(): void {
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
  mobileGoogleCastBridge.stop();
  mobileDlnaController.dispose();
  googleCastDevices = [];
  mdnsCastDevices = [];
  dlnaDevices = [];
  stompClient?.stop();
  stompClient = null;
}

export function stopSonusConnect(): void {
  connectGeneration += 1;
  lastStartedUserId = null;
  lastStartedUsername = undefined;
  teardownConnectResources();
  mobileConnectStore.getState().reset();
}

export async function fetchConnectDevicesSnapshot(): Promise<void> {
  try {
    const snapshot = await mobileApiClient.getConnectDevices();
    if (snapshot && Array.isArray(snapshot.devices)) {
      mobileConnectStore.getState().applySessionSnapshot(snapshot);
    }
  } catch {
    // Ignore transient network errors
  }
}

export function refreshAllDevices(): void {
  void fetchConnectDevicesSnapshot();
  if (stompClient) {
    stompClient.refreshDevicesSnapshot();
  } else if (lastStartedUserId) {
    void startSonusConnect(lastStartedUserId, lastStartedUsername);
  }
  try {
    mobileGoogleCastBridge.refreshDiscovery();
  } catch {
    // Ignore native Google Cast refresh errors
  }
  void mobileDlnaController.scanOnce();
  try {
    if (mobileMdnsScanner.isNativeAvailable()) {
      mobileMdnsScanner.start({
        onDeviceFound: (device) => {
          const idx = mdnsCastDevices.findIndex((d) => d.deviceId === device.deviceId);
          if (idx >= 0) {
            mdnsCastDevices[idx] = device;
          } else {
            mdnsCastDevices = [...mdnsCastDevices, device];
          }
          syncMergedLocalCastDevices();
        },
        onDeviceRemoved: (id) => {
          mdnsCastDevices = mdnsCastDevices.filter((d) => d.deviceId !== id);
          syncMergedLocalCastDevices();
        },
      });
    }
  } catch {
    // Ignore mDNS restart errors
  }
}

export function sendRemoteCommand(
  action: ConnectCommandAction,
  payload: Record<string, unknown> = {}
): void {
  const state = mobileConnectStore.getState();
  const activeTv = state.activeCastDevice;

  // Direct TV pilot commands (Chromecast or DLNA)
  if (activeTv) {
    void (async () => {
      try {
        switch (action) {
          case 'PAUSE':
            if (activeTv.type === 'CHROMECAST') {
              await mobileGoogleCastBridge.pause();
            } else {
              await mobileDlnaController.pause();
            }
            applyTvPlaybackUpdate({
              isPlaying: false,
              positionMs: state.remotePlaybackState?.positionMs ?? 0,
              durationMs: state.remotePlaybackState?.durationMs ?? 0,
              volume: state.remotePlaybackState?.volume ?? 0.85,
            });
            break;

          case 'RESUME':
            if (activeTv.type === 'CHROMECAST') {
              await mobileGoogleCastBridge.resume();
            } else {
              await mobileDlnaController.resume();
            }
            applyTvPlaybackUpdate({
              isPlaying: true,
              positionMs: state.remotePlaybackState?.positionMs ?? 0,
              durationMs: state.remotePlaybackState?.durationMs ?? 0,
              volume: state.remotePlaybackState?.volume ?? 0.85,
            });
            break;

          case 'SEEK':
            if (typeof payload.positionMs === 'number') {
              const clamped = Math.max(0, Math.round(payload.positionMs));
              if (activeTv.type === 'CHROMECAST') {
                await mobileGoogleCastBridge.seek(clamped);
              } else {
                await mobileDlnaController.seek(clamped);
              }
              applyTvPlaybackUpdate({
                isPlaying: state.remotePlaybackState?.isPlaying ?? true,
                positionMs: clamped,
                durationMs: state.remotePlaybackState?.durationMs ?? 0,
                volume: state.remotePlaybackState?.volume ?? 0.85,
              });
            }
            break;

          case 'SET_VOLUME':
            if (typeof payload.volume === 'number') {
              const clamped = Math.max(0, Math.min(1, payload.volume));
              if (activeTv.type === 'CHROMECAST') {
                await mobileGoogleCastBridge.setVolume(clamped);
              } else {
                await mobileDlnaController.setVolume(clamped);
              }
              applyTvPlaybackUpdate({
                isPlaying: state.remotePlaybackState?.isPlaying ?? true,
                positionMs: state.remotePlaybackState?.positionMs ?? 0,
                durationMs: state.remotePlaybackState?.durationMs ?? 0,
                volume: clamped,
              });
            }
            break;

          case 'NEXT': {
            await mobilePlayerStore.getState().nextTrack(true);
            mobilePlayerStore.getState().setIsPlaying(false);
            await TrackPlayer.pause().catch(() => {});
            const next = mobilePlayerStore.getState().currentTrack;
            if (next) {
              await castTrackToTv(activeTv, next, 0);
            }
            break;
          }

          case 'PREV': {
            await mobilePlayerStore.getState().previousTrack();
            mobilePlayerStore.getState().setIsPlaying(false);
            await TrackPlayer.pause().catch(() => {});
            const prev = mobilePlayerStore.getState().currentTrack;
            if (prev) {
              await castTrackToTv(activeTv, prev, 0);
            }
            break;
          }

          case 'PLAY_TRACK': {
            const track = payload.track as Track | undefined;
            const posMs = typeof payload.positionMs === 'number' ? payload.positionMs : 0;
            const queue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : null;
            if (track) {
              const cur = mobilePlayerStore.getState();
              const nextQueue = queue && queue.length > 0 ? queue : cur.queue;
              const foundIdx = nextQueue.findIndex((t) => t.id === track.id);
              mobilePlayerStore.setState({
                queue: nextQueue.length > 0 ? nextQueue : [track],
                currentTrack: track,
                currentIndex: foundIdx >= 0 ? foundIdx : 0,
                isPlaying: false,
              });
              await castTrackToTv(activeTv, track, posMs);
            }
            break;
          }

          case 'SYNC_QUEUE': {
            if (Array.isArray(payload.queue)) {
              const queue = payload.queue as Track[];
              const idx = typeof payload.currentIndex === 'number' ? payload.currentIndex : 0;
              mobilePlayerStore.setState({ queue, currentIndex: idx });
            }
            break;
          }

          default:
            break;
        }
      } catch (err) {
        mobileConnectStore
          .getState()
          .setNotice(
            err instanceof Error ? err.message : 'Błąd sterowania odtwarzaniem na TV.'
          );
      }
    })();
    return;
  }

  // Sonus <-> Sonus STOMP command
  const targetId = state.activeDeviceId;
  if (targetId && targetId !== state.selfDeviceId) {
    stompClient?.sendCommand(targetId, action, payload);
  }
}

/**
 * Switches playback back to this phone seamlessly at the exact remote/TV positionMs.
 */
export async function handoffBackToPhone(): Promise<void> {
  const state = mobileConnectStore.getState();
  const remote = state.remotePlaybackState;
  const activeTv = state.activeCastDevice;

  if (activeTv) {
    const tvPosMs = remote?.positionMs ?? 0;
    const tvWasPlaying = remote?.isPlaying !== false;
    if (activeTv.type === 'CHROMECAST') {
      await mobileGoogleCastBridge.stopCasting();
    } else if (activeTv.type === 'DLNA') {
      await mobileDlnaController.stop();
    }
    mobileConnectStore.getState().setActiveCastDevice(null);

    const localPlayer = mobilePlayerStore.getState();
    const targetTrack = remote?.currentTrack ?? localPlayer.currentTrack;
    if (targetTrack) {
      const targetQueue =
        localPlayer.queue.length > 0 ? localPlayer.queue : [targetTrack];
      const foundIdx = targetQueue.findIndex((t) => t.id === targetTrack.id);
      const startIdx = foundIdx >= 0 ? foundIdx : 0;
      const prevUrl = localPlayer.resolvedAudioUrl;
      pendingLocalResumePositionMs = Math.max(0, Math.round(tvPosMs));
      pendingLocalResumeAutoPlay = tvWasPlaying;

      await localPlayer.playQueue(targetQueue, startIdx);
      const after = mobilePlayerStore.getState();
      if (!tvWasPlaying) {
        after.setIsPlaying(false);
      }
      if (
        after.currentTrack &&
        after.resolvedAudioUrl &&
        after.resolvedAudioUrl === prevUrl &&
        pendingLocalResumePositionMs !== null
      ) {
        const { positionMs, autoPlay } = consumePendingLocalResume();
        await loadAndPlayNativeTrack(
          after.currentTrack,
          after.resolvedAudioUrl,
          positionMs,
          autoPlay
        );
      }
    }
    publishLocalState(tvWasPlaying);
    return;
  }

  const prevTargetId = state.activeDeviceId;
  if (prevTargetId && prevTargetId !== state.selfDeviceId) {
    stompClient?.sendCommand(prevTargetId, 'PAUSE', {
      reason: 'TRANSFERRED_TO_ANOTHER_DEVICE',
      newActiveDeviceId: state.selfDeviceId,
    });
  }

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
 * Selects any device from the unified "Odtwarzaj na" list (This Phone, Desktop/Mobile Sonus, Chromecast, DLNA TV).
 */
export async function selectConnectDevice(device: ConnectDevice): Promise<void> {
  const state = mobileConnectStore.getState();
  if (device.isCurrentDevice || device.deviceId === state.selfDeviceId) {
    await handoffBackToPhone();
    return;
  }

  const localPlayer = mobilePlayerStore.getState();
  const isCurrentlyRemote = state.isRemoteMode();
  const activeTrack = isCurrentlyRemote
    ? (state.remotePlaybackState?.currentTrack ?? localPlayer.currentTrack)
    : localPlayer.currentTrack;

  let activePositionMs = isCurrentlyRemote
    ? (state.remotePlaybackState?.positionMs ?? 0)
    : localPlayer.positionMs;

  if (!isCurrentlyRemote) {
    try {
      const prog = await TrackPlayer.getProgress();
      if (Number.isFinite(prog.position) && prog.position > 0) {
        activePositionMs = Math.round(prog.position * 1000);
      }
    } catch {
      // Fallback to store positionMs
    }
  }

  // Chromecast / DLNA Smart TV directly from phone
  if (device.type === 'CHROMECAST' || device.type === 'DLNA') {
    if (!activeTrack) {
      mobileConnectStore
        .getState()
        .setNotice('Najpierw wybierz utwór do odtworzenia na telewizorze.');
      return;
    }

    // Pause any other remote Sonus device first
    if (
      !state.activeCastDevice &&
      state.activeDeviceId &&
      state.activeDeviceId !== state.selfDeviceId
    ) {
      stompClient?.sendCommand(state.activeDeviceId, 'PAUSE', {
        reason: 'TRANSFERRED_TO_ANOTHER_DEVICE',
        newActiveDeviceId: device.deviceId,
      });
    }

    // Ensure local queue has the active track for seamless auto-next on TV
    if (localPlayer.queue.length === 0 || !localPlayer.currentTrack) {
      const fallbackQueue =
        state.remotePlaybackState?.queue && state.remotePlaybackState.queue.length > 0
          ? state.remotePlaybackState.queue
          : [activeTrack];
      const idx = Math.max(0, fallbackQueue.findIndex((t) => t.id === activeTrack.id));
      mobilePlayerStore.setState({
        queue: fallbackQueue,
        currentTrack: activeTrack,
        currentIndex: idx,
        isPlaying: false,
      });
    }

    try {
      await castTrackToTv(device, activeTrack, activePositionMs);
    } catch (err) {
      mobileConnectStore
        .getState()
        .setNotice(
          err instanceof Error
            ? err.message
            : `Nie udało się połączyć z „${device.deviceName}”.`
        );
    }
    return;
  }

  // Transfer playback to another Sonus device (e.g. Desktop)
  if (state.activeCastDevice) {
    if (state.activeCastDevice.type === 'CHROMECAST') {
      await mobileGoogleCastBridge.stopCasting();
    } else if (state.activeCastDevice.type === 'DLNA') {
      await mobileDlnaController.stop();
    }
    mobileConnectStore.getState().setActiveCastDevice(null);
  }

  const snapshot = await buildLocalPlaybackSnapshot(true);
  snapshot.positionMs = activePositionMs;
  snapshot.isPlaying = true;

  localPlayer.setIsPlaying(false);
  await TrackPlayer.pause().catch(() => {});

  mobileConnectStore.getState().setActiveDeviceId(device.deviceId);
  stompClient?.transferPlayback(device.deviceId, snapshot);
}

/**
 * Plays a track either locally or on the active remote Sonus / Cast / DLNA device.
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
 * Plays a queue either locally or on the active remote Sonus / Cast / DLNA device.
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
