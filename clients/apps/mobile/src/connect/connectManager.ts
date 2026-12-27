import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import TrackPlayer from 'react-native-track-player';
import {
  createConnectStore,
  SONUS_CONNECT_DEFAULT_PORT,
  SonusConnectClient,
  type ConnectPlatform,
  type ConnectState,
  type ControllerCommandMessage,
  type DiscoveredDevice,
  type HandoffToControllerMessage,
  type RemotePlaybackState,
  type Track,
} from '@sonus/shared';
import { useStore } from 'zustand';
import { mobileApiClient, mobilePlayerStore } from '../lib/sonus';
import { loadAndPlayNativeTrack } from '../player/trackPlayerService';
import { MobileMdnsScanner } from './mdnsScanner';

const DEVICE_ID_STORAGE_KEY = 'sonus.mobile.connect.deviceId';
const AUTO_CONNECT_POLL_MS = 12_000;
const CONTROLLER_SYNC_INTERVAL_MS = 1000;

let pendingLocalResumePositionMs: number | null = null;
let pendingLocalResumeAutoPlay = true;

let autoConnectActive = false;
let autoConnectUserId: string | null = null;
let autoConnectUsername: string | undefined;
let autoConnectInFlight = false;
let autoConnectUnsubscribe: (() => void) | null = null;
let autoConnectTimer: ReturnType<typeof setInterval> | null = null;
let controllerSyncTimer: ReturnType<typeof setInterval> | null = null;
let controllerPlayerUnsub: (() => void) | null = null;
let bidirectionalWired = false;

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

export const mobileConnectStore = createConnectStore();

export const mobileConnectClient = new SonusConnectClient({
  store: mobileConnectStore,
});

export const mobileMdnsScanner = new MobileMdnsScanner();

export function useMobileConnectStore<T>(selector: (state: ConnectState) => T): T {
  return useStore(mobileConnectStore, selector);
}

async function getOrCreateDeviceId(): Promise<string> {
  try {
    const existing = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim().length > 0) {
      return existing;
    }
    const generated = `mobile-${Platform.OS}-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `mobile-${Platform.OS}-${Date.now().toString(36)}`;
  }
}

function getApiServerHost(): string | null {
  try {
    const baseUrl = mobileApiClient.getBaseUrl();
    const match = baseUrl.match(/^https?:\/\/([^/:?#]+)/i);
    const host = match?.[1]?.trim();
    if (!host) {
      return null;
    }
    return host;
  } catch {
    return null;
  }
}

export function startMdnsDiscovery(silent = false): boolean {
  const store = mobileConnectStore.getState();
  if (!silent) {
    store.clearDiscoveredDevices(true);
  }
  return mobileMdnsScanner.start({
    onStart: () => mobileConnectStore.getState().setScanning(true),
    onStop: () => mobileConnectStore.getState().setScanning(false),
    onDeviceFound: (device) => mobileConnectStore.getState().upsertDiscoveredDevice(device),
    onDeviceRemoved: (id) => mobileConnectStore.getState().removeDiscoveredDevice(id),
    onError: (msg) => {
      if (!silent) {
        mobileConnectStore.getState().setError(msg);
      }
    },
  });
}

export function stopMdnsDiscovery(): void {
  mobileMdnsScanner.stop();
  mobileConnectStore.getState().setScanning(false);
}

export function isAutoConnectRunning(): boolean {
  return autoConnectActive;
}

export function setAutoConnectEnabled(
  enabled: boolean,
  userId?: string,
  username?: string
): void {
  if (!enabled) {
    stopAutoConnect();
    return;
  }
  const targetUserId = userId ?? autoConnectUserId;
  if (targetUserId) {
    startAutoConnect(targetUserId, username ?? autoConnectUsername);
  }
}

export function refreshAllDevices(): void {
  if (mobileMdnsScanner.isNativeAvailable()) {
    startMdnsDiscovery(false);
  }
  if (mobileConnectClient.isSocketLinked()) {
    mobileConnectClient.refreshRemoteDevices();
  }
}

async function buildLocalControllerSnapshot(): Promise<RemotePlaybackState> {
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

function pushLocalStateToDesktop(activeOnController?: boolean): void {
  if (!mobileConnectClient.isSocketLinked()) {
    return;
  }
  const isLocalActive =
    activeOnController !== undefined
      ? activeOnController
      : mobileConnectStore.getState().mode === 'local';
  void buildLocalControllerSnapshot().then((snapshot) => {
    mobileConnectClient.sendControllerStateUpdate(snapshot, isLocalActive);
  });
}

function ensureBidirectionalHandlers(): void {
  if (bidirectionalWired) {
    return;
  }
  bidirectionalWired = true;

  mobileConnectClient.setBidirectionalHandlers({
    onHandoffToController: (msg: HandoffToControllerMessage) => {
      void (async () => {
        mobileConnectStore
          .getState()
          .setMode('local', 'Przełączono odtwarzanie na ten telefon.');

        const targetQueue =
          msg.queue.length > 0 ? msg.queue : msg.track ? [msg.track] : [];
        if (targetQueue.length > 0) {
          const safeIdx = Math.min(Math.max(0, msg.currentIndex), targetQueue.length - 1);
          const prevUrl = mobilePlayerStore.getState().resolvedAudioUrl;
          pendingLocalResumePositionMs = Math.max(0, Math.round(msg.positionMs || 0));
          pendingLocalResumeAutoPlay = msg.autoPlay !== false;

          await mobilePlayerStore.getState().playQueue(targetQueue, safeIdx);
          const after = mobilePlayerStore.getState();

          if (!msg.autoPlay) {
            after.setIsPlaying(false);
          }

          // Guard: if the exact same resolvedAudioUrl was returned (e.g. fast cached URL)
          // and React didn't re-fire the [resolvedAudioUrl] effect, trigger native load directly.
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
        pushLocalStateToDesktop(true);
      })();
    },

    onReclaimToDesktop: () => {
      void (async () => {
        mobilePlayerStore.getState().setIsPlaying(false);
        try {
          await TrackPlayer.pause();
        } catch {
          // Ignore if TrackPlayer isn't playing
        }
        mobileConnectStore.getState().setMode('remote');
        pushLocalStateToDesktop(false);
      })();
    },

    onControllerCommand: (msg: ControllerCommandMessage) => {
      void (async () => {
        const player = mobilePlayerStore.getState();
        const payload = msg.payload ?? {};

        switch (msg.action) {
          case 'PAUSE': {
            player.setIsPlaying(false);
            try {
              await TrackPlayer.pause();
            } catch {
              // Ignore
            }
            break;
          }

          case 'RESUME': {
            if (player.currentTrack) {
              player.setIsPlaying(true);
              try {
                await TrackPlayer.play();
              } catch {
                // Ignore
              }
            }
            break;
          }

          case 'NEXT': {
            await player.nextTrack(true);
            break;
          }

          case 'PREV': {
            await player.previousTrack();
            break;
          }

          case 'SEEK': {
            const posMs = typeof payload.positionMs === 'number' ? payload.positionMs : 0;
            const clamped = Math.max(0, posMs);
            player.setProgress(clamped);
            try {
              await TrackPlayer.seekTo(clamped / 1000);
            } catch {
              // Ignore
            }
            break;
          }

          case 'SET_VOLUME': {
            const vol = typeof payload.volume === 'number' ? payload.volume : 0.85;
            const clamped = Math.min(1, Math.max(0, vol));
            player.setVolume(clamped);
            try {
              await TrackPlayer.setVolume(clamped);
            } catch {
              // Ignore
            }
            break;
          }

          case 'SYNC_QUEUE': {
            const incomingQueue = Array.isArray(payload.queue)
              ? (payload.queue as Track[])
              : [];
            if (incomingQueue.length === 0) {
              break;
            }
            const idx =
              typeof payload.currentIndex === 'number' && Number.isFinite(payload.currentIndex)
                ? Math.min(Math.max(0, Math.floor(payload.currentIndex)), incomingQueue.length - 1)
                : 0;
            const autoPlay = payload.autoPlay !== false;
            const posMs =
              typeof payload.positionMs === 'number' && Number.isFinite(payload.positionMs)
                ? payload.positionMs
                : 0;

            if (autoPlay) {
              pendingLocalResumePositionMs = Math.max(0, Math.round(posMs));
              pendingLocalResumeAutoPlay = true;
              await player.playQueue(incomingQueue, idx);
            } else {
              mobilePlayerStore.setState({ queue: [...incomingQueue] });
            }
            break;
          }

          case 'PLAY_TRACK': {
            const sonusId =
              typeof payload.sonusId === 'string'
                ? payload.sonusId
                : typeof payload.sonus_id === 'string'
                  ? payload.sonus_id
                  : null;
            if (!sonusId) {
              break;
            }
            const posMs =
              typeof payload.positionMs === 'number' && Number.isFinite(payload.positionMs)
                ? payload.positionMs
                : 0;
            let track: Track | null =
              (payload.track as Track | undefined) ??
              player.queue.find((t) => t.id === sonusId) ??
              null;
            if (!track) {
              try {
                track = await mobileApiClient.getTrack(sonusId);
              } catch {
                break;
              }
            }
            if (player.currentTrack?.id === track.id && player.resolvedAudioUrl) {
              if (posMs > 0) {
                try {
                  await TrackPlayer.seekTo(posMs / 1000);
                } catch {
                  // Ignore
                }
              }
              player.setIsPlaying(true);
              try {
                await TrackPlayer.play();
              } catch {
                // Ignore
              }
            } else {
              pendingLocalResumePositionMs = Math.max(0, Math.round(posMs));
              pendingLocalResumeAutoPlay = true;
              await player.playTrack(track);
            }
            break;
          }

          default:
            break;
        }

        pushLocalStateToDesktop(true);
      })();
    },
  });
}

function startControllerStateSyncLoop(): void {
  stopControllerStateSyncLoop();
  controllerPlayerUnsub = mobilePlayerStore.subscribe((state, prev) => {
    if (!mobileConnectClient.isSocketLinked() || mobileConnectStore.getState().mode !== 'local') {
      return;
    }
    if (
      state.isPlaying !== prev.isPlaying ||
      state.currentTrack?.id !== prev.currentTrack?.id ||
      state.volume !== prev.volume ||
      state.isMuted !== prev.isMuted ||
      state.currentIndex !== prev.currentIndex
    ) {
      pushLocalStateToDesktop(true);
    }
  });

  controllerSyncTimer = setInterval(() => {
    if (
      mobileConnectClient.isSocketLinked() &&
      mobileConnectStore.getState().mode === 'local' &&
      mobilePlayerStore.getState().currentTrack
    ) {
      pushLocalStateToDesktop(true);
    }
  }, CONTROLLER_SYNC_INTERVAL_MS);
}

function stopControllerStateSyncLoop(): void {
  if (controllerPlayerUnsub) {
    controllerPlayerUnsub();
    controllerPlayerUnsub = null;
  }
  if (controllerSyncTimer) {
    clearInterval(controllerSyncTimer);
    controllerSyncTimer = null;
  }
}

/**
 * Casts audio to a Smart TV (DLNA / Chromecast) directly from Mobile.
 * Automatically connects & hands off to the same-account Sonus Desktop bridge if not yet connected.
 */
export async function castToTvSmart(
  tv: DiscoveredDevice,
  username?: string,
  userId?: string
): Promise<void> {
  const localTrack = mobilePlayerStore.getState().currentTrack;
  const remoteTrack = mobileConnectStore.getState().remoteState?.currentTrack ?? null;
  if (!localTrack && !remoteTrack) {
    throw new Error('Najpierw wybierz utwór do odtworzenia, aby wysłać dźwięk na telewizor.');
  }

  if (!mobileConnectClient.isSocketLinked()) {
    const discovered = mobileConnectStore.getState().discoveredDevices;
    const targetUid = userId ?? autoConnectUserId ?? undefined;
    let desktop = discovered.find(
      (d) => (!d.kind || d.kind === 'sonus') && (!targetUid || !d.userId || d.userId === targetUid)
    );
    if (!desktop) {
      const apiHost = getApiServerHost();
      if (apiHost) {
        desktop = {
          id: `sonus:${apiHost}:${SONUS_CONNECT_DEFAULT_PORT}`,
          name: `Sonus (${apiHost})`,
          host: apiHost,
          port: SONUS_CONNECT_DEFAULT_PORT,
          kind: 'sonus',
          userId: targetUid,
          source: 'mdns',
          lastSeenAt: Date.now(),
        };
      }
    }
    if (!desktop) {
      throw new Error(
        'Uruchom Sonus Desktop w tej samej sieci Wi-Fi, aby wysyłać dźwięk na telewizor.'
      );
    }
    await connectAndHandoff(desktop, username, targetUid);
  } else if (mobileConnectStore.getState().mode === 'local') {
    const activeDev = mobileConnectStore.getState().activeDevice;
    if (activeDev) {
      await connectAndHandoff(activeDev, username, userId);
    }
  }

  mobileConnectClient.castToTv(tv.id);
}

/**
 * Stops casting on the active TV while keeping playback on the connected Desktop computer.
 */
export function stopTvCastSmart(): void {
  if (mobileConnectClient.isSocketLinked()) {
    mobileConnectClient.stopCast();
  }
}

/**
 * Attempts a silent Spotify-like background connection to a same-account Sonus desktop app.
 * - Keeps the WebSocket permanently linked even when the phone is playing locally,
 *   so Desktop immediately sees this Phone as a selectable playback target!
 */
async function tryAutoConnectCandidate(device: DiscoveredDevice): Promise<boolean> {
  if (!autoConnectActive || !autoConnectUserId || autoConnectInFlight) {
    return false;
  }
  if (mobileConnectClient.isSocketLinked()) {
    return false;
  }
  const currentStatus = mobileConnectStore.getState().status;
  if (currentStatus === 'connecting' || currentStatus === 'awaiting_approval') {
    return false;
  }
  if (device.userId && device.userId !== autoConnectUserId) {
    return false;
  }

  ensureBidirectionalHandlers();
  autoConnectInFlight = true;
  try {
    const deviceId = await getOrCreateDeviceId();
    const platform: ConnectPlatform = Platform.OS === 'ios' ? 'ios' : 'android';
    const deviceName = autoConnectUsername
      ? `Telefon (${autoConnectUsername})`
      : Platform.OS === 'ios'
        ? 'Sonus iPhone'
        : 'Sonus Android';

    const approved = await mobileConnectClient.connect(device, {
      deviceId,
      deviceName,
      platform,
      userId: autoConnectUserId,
    });

    // Save verified desktop receiver into discoveredDevices (so it is always listed even if mDNS is blocked)
    mobileConnectStore.getState().upsertDiscoveredDevice({
      ...device,
      name: approved.receiverName || device.name,
      kind: 'sonus',
      userId: autoConnectUserId,
    });

    const localPlayer = mobilePlayerStore.getState();
    const desktopPlaying = Boolean(approved.currentState?.isPlaying);
    const localPlaying = Boolean(localPlayer.isPlaying && localPlayer.currentTrack);

    if (localPlaying && !desktopPlaying) {
      // Phone is actively playing music and PC is idle -> stay linked in local mode
      // and push Phone's live playback state to Desktop so PC shows & controls Phone!
      mobileConnectStore.getState().setMode('local');
      pushLocalStateToDesktop(true);
      return true;
    }

    if (desktopPlaying && localPlaying) {
      // Desktop is playing -> pause local TrackPlayer so only one device plays
      localPlayer.setIsPlaying(false);
      try {
        await TrackPlayer.pause();
      } catch {
        // Ignore if TrackPlayer isn't playing
      }
    }

    return true;
  } catch {
    // Background probe failed (PC closed, firewall, or different account) -> stay quiet
    mobileConnectStore.getState().clearMessages();
    if (mobileConnectStore.getState().status === 'error') {
      mobileConnectStore.getState().disconnectLocal();
    }
    return false;
  } finally {
    autoConnectInFlight = false;
  }
}

async function runAutoConnectSweep(): Promise<void> {
  if (!autoConnectActive || !autoConnectUserId) {
    return;
  }
  if (mobileConnectClient.isSocketLinked() || autoConnectInFlight) {
    return;
  }

  const discovered = mobileConnectStore.getState().discoveredDevices;
  const sameAccountDevices = discovered.filter(
    (d) =>
      (!d.kind || d.kind === 'sonus') &&
      (!d.userId || d.userId === autoConnectUserId)
  );

  for (const dev of sameAccountDevices) {
    const ok = await tryAutoConnectCandidate(dev);
    if (ok) {
      return;
    }
  }

  // Fallback direct probe on the API server host (works over both LAN Wi-Fi and USB `adb reverse`
  // even when Android/router blocks mDNS multicast packets)
  const apiHost = getApiServerHost();
  if (apiHost) {
    const alreadyTried = sameAccountDevices.some(
      (d) => d.host === apiHost && d.port === SONUS_CONNECT_DEFAULT_PORT
    );
    if (!alreadyTried) {
      const candidate: DiscoveredDevice = {
        id: `sonus:${apiHost}:${SONUS_CONNECT_DEFAULT_PORT}`,
        name: `Sonus (${apiHost})`,
        host: apiHost,
        port: SONUS_CONNECT_DEFAULT_PORT,
        kind: 'sonus',
        userId: autoConnectUserId,
        source: 'mdns',
        lastSeenAt: Date.now(),
      };
      await tryAutoConnectCandidate(candidate);
    }
  }
}

/**
 * Starts Spotify-style automatic same-account discovery & background connection
 * as soon as the user logs into the mobile app.
 */
export function startAutoConnect(userId: string, username?: string): void {
  stopAutoConnect();
  ensureBidirectionalHandlers();
  startControllerStateSyncLoop();
  autoConnectActive = true;
  autoConnectUserId = userId;
  autoConnectUsername = username;

  if (mobileMdnsScanner.isNativeAvailable()) {
    startMdnsDiscovery(true);
  }

  autoConnectUnsubscribe = mobileConnectStore.subscribe((state, prev) => {
    if (
      !autoConnectActive ||
      state.status === 'connected' ||
      state.discoveredDevices === prev.discoveredDevices
    ) {
      return;
    }
    const candidate = state.discoveredDevices.find(
      (d) =>
        (!d.kind || d.kind === 'sonus') &&
        (!d.userId || d.userId === autoConnectUserId)
    );
    if (candidate) {
      void tryAutoConnectCandidate(candidate);
    }
  });

  // Initial immediate sweep (covers direct Wi-Fi / USB `adb reverse` even before mDNS resolves)
  void runAutoConnectSweep();

  // Gentle periodic sweep in case the Desktop app is opened after Mobile
  autoConnectTimer = setInterval(() => {
    void runAutoConnectSweep();
  }, AUTO_CONNECT_POLL_MS);
}

export function stopAutoConnect(): void {
  autoConnectActive = false;
  autoConnectUserId = null;
  autoConnectUsername = undefined;
  stopControllerStateSyncLoop();
  if (autoConnectUnsubscribe) {
    autoConnectUnsubscribe();
    autoConnectUnsubscribe = null;
  }
  if (autoConnectTimer) {
    clearInterval(autoConnectTimer);
    autoConnectTimer = null;
  }
  stopMdnsDiscovery();
}

/**
 * Connects to a desktop receiver (instant same-account handshake, zero popups)
 * and performs forward Handoff if the phone currently has an active track.
 */
export async function connectAndHandoff(
  device: DiscoveredDevice,
  username?: string,
  userId?: string
): Promise<void> {
  ensureBidirectionalHandlers();
  const currentActive = mobileConnectStore.getState().activeDevice;
  const alreadyLinkedHere =
    mobileConnectClient.isSocketLinked() &&
    currentActive !== null &&
    currentActive.host === device.host &&
    currentActive.port === device.port;

  if (alreadyLinkedHere) {
    mobileConnectStore.getState().setMode('remote');
    pushLocalStateToDesktop(false);
  } else {
    const deviceId = await getOrCreateDeviceId();
    const platform: ConnectPlatform = Platform.OS === 'ios' ? 'ios' : 'android';
    const deviceName = username
      ? `Telefon (${username})`
      : Platform.OS === 'ios'
        ? 'Sonus iPhone'
        : 'Sonus Android';

    await mobileConnectClient.connect(device, {
      deviceId,
      deviceName,
      platform,
      userId: userId ?? autoConnectUserId ?? undefined,
    });
  }

  // Forward Handoff: if the phone currently has a track loaded/playing, hand it off to Electron
  const localPlayer = mobilePlayerStore.getState();
  if (localPlayer.currentTrack) {
    let positionMs = localPlayer.positionMs;
    try {
      const prog = await TrackPlayer.getProgress();
      if (Number.isFinite(prog.position) && prog.position > 0) {
        positionMs = Math.round(prog.position * 1000);
      }
    } catch {
      // Fallback to store positionMs
    }

    const wasPlaying = localPlayer.isPlaying;
    const activeTrack = localPlayer.currentTrack;
    const activeQueue =
      localPlayer.queue.length > 0 ? localPlayer.queue : [activeTrack];
    const activeIndex = Math.max(
      0,
      localPlayer.currentIndex >= 0
        ? localPlayer.currentIndex
        : activeQueue.findIndex((t) => t.id === activeTrack.id)
    );

    // Pause local audio immediately so only the desktop plays
    localPlayer.setIsPlaying(false);
    try {
      await TrackPlayer.pause();
    } catch {
      // Ignore if TrackPlayer isn't playing
    }

    mobileConnectClient.syncQueue(activeQueue, activeIndex, wasPlaying, positionMs);
    if (wasPlaying) {
      mobileConnectClient.playTrack(activeTrack.id, positionMs, activeTrack);
    }
  }
}

/**
 * Reverse Handoff ("Przełącz z powrotem na ten telefon"):
 * Pauses desktop/TV playback, keeps the Wi-Fi link open so Desktop can still see & control
 * this Phone as an active player, and resumes locally from the desktop's current position.
 */
export async function handoffBackToPhone(): Promise<void> {
  const connectState = mobileConnectStore.getState();
  const remote = connectState.remoteState;

  if (mobileConnectClient.isSocketLinked()) {
    if (remote?.activeCastDevice) {
      mobileConnectClient.stopCast();
    }
    mobileConnectClient.pause();
    mobileConnectStore
      .getState()
      .setMode('local', 'Przełączono odtwarzanie na ten telefon.');
  } else {
    mobileConnectClient.disconnect('Przełączono odtwarzanie na ten telefon.');
  }

  if (!remote || !remote.currentTrack) {
    pushLocalStateToDesktop(true);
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
  pushLocalStateToDesktop(true);
}

/**
 * Plays a track either locally or on the connected desktop receiver when in remote mode.
 */
export async function playTrackSmart(
  track: Track,
  contextQueue?: Track[]
): Promise<void> {
  if (mobileConnectClient.isConnected()) {
    const queue = contextQueue && contextQueue.length > 0 ? contextQueue : [track];
    const idx = Math.max(
      0,
      queue.findIndex((t) => t.id === track.id)
    );
    mobileConnectClient.syncQueue(queue, idx, true, 0);
    mobileConnectClient.playTrack(track.id, 0, track);
    return;
  }

  await mobilePlayerStore.getState().playTrack(track, contextQueue);
}

/**
 * Plays a queue either locally or on the connected desktop receiver when in remote mode.
 */
export async function playQueueSmart(
  tracks: Track[],
  startIndex = 0
): Promise<void> {
  if (tracks.length === 0) {
    return;
  }
  if (mobileConnectClient.isConnected()) {
    const safeIdx = Math.min(Math.max(0, startIndex), tracks.length - 1);
    const track = tracks[safeIdx];
    mobileConnectClient.syncQueue(tracks, safeIdx, true, 0);
    mobileConnectClient.playTrack(track.id, 0, track);
    return;
  }

  await mobilePlayerStore.getState().playQueue(tracks, startIndex);
}
