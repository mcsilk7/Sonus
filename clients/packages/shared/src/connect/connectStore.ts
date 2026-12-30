import { createStore, type StoreApi } from 'zustand/vanilla';
import type {
  ConnectConnectionStatus,
  ConnectDevice,
  ConnectDeviceType,
  PendingPairRequest,
  PlaybackStateSnapshot,
  SessionDevicesSnapshot,
} from './types';

export interface ConnectState {
  selfDeviceId: string | null;
  selfDeviceName: string;
  selfDeviceType: ConnectDeviceType;
  connectionStatus: ConnectConnectionStatus;

  /** Sonus Desktop / Mobile devices synced from Spring WebSocket Session Hub */
  sonusDevices: ConnectDevice[];
  /** Locally discovered Chromecast / DLNA TVs on the same Wi-Fi */
  localCastDevices: ConnectDevice[];

  /** Single source of truth for which device currently owns playback */
  activeDeviceId: string | null;
  activeCastDevice: ConnectDevice | null;
  remotePlaybackState: PlaybackStateSnapshot | null;

  trustedDeviceIds: string[];
  pendingPairRequest: PendingPairRequest | null;
  isScanning: boolean;
  notice: string | null;
  error: string | null;

  // Actions
  setSelfIdentity: (deviceId: string, deviceName: string, type: ConnectDeviceType) => void;
  setConnectionStatus: (status: ConnectConnectionStatus) => void;
  applySessionSnapshot: (snapshot: SessionDevicesSnapshot) => void;
  applyRemotePlaybackState: (state: PlaybackStateSnapshot) => void;
  setLocalCastDevices: (devices: ConnectDevice[]) => void;
  upsertLocalCastDevice: (device: ConnectDevice) => void;
  removeLocalCastDevice: (deviceId: string) => void;
  setActiveDeviceId: (deviceId: string | null) => void;
  setActiveCastDevice: (device: ConnectDevice | null) => void;
  setPendingPairRequest: (req: PendingPairRequest | null) => void;
  setScanning: (scanning: boolean) => void;
  setNotice: (notice: string | null) => void;
  setError: (error: string | null) => void;
  reset: () => void;

  // Derived helpers
  isRemoteMode: () => boolean;
  getActiveDevice: () => ConnectDevice | null;
  getUnifiedDevices: () => ConnectDevice[];
}

export function createConnectStore(): StoreApi<ConnectState> {
  return createStore<ConnectState>((set, get) => ({
    selfDeviceId: null,
    selfDeviceName: 'Sonus',
    selfDeviceType: 'SONUS_DESKTOP',
    connectionStatus: 'disconnected',

    sonusDevices: [],
    localCastDevices: [],

    activeDeviceId: null,
    activeCastDevice: null,
    remotePlaybackState: null,

    trustedDeviceIds: [],
    pendingPairRequest: null,
    isScanning: false,
    notice: null,
    error: null,

    setSelfIdentity: (deviceId, deviceName, type) =>
      set({
        selfDeviceId: deviceId,
        selfDeviceName: deviceName,
        selfDeviceType: type,
      }),

    setConnectionStatus: (connectionStatus) =>
      set((state) => ({
        connectionStatus,
        // If disconnected and we were controlling another Sonus device, fall back cleanly to local
        ...(connectionStatus === 'disconnected' &&
        !state.activeCastDevice &&
        state.activeDeviceId &&
        state.activeDeviceId !== state.selfDeviceId
          ? { activeDeviceId: state.selfDeviceId }
          : {}),
      })),

    applySessionSnapshot: (snapshot) =>
      set((state) => {
        const mapped = (snapshot.devices ?? []).map((d) => ({
          ...d,
          isOnline: d.isOnline !== false,
          isCurrentDevice: d.deviceId === state.selfDeviceId,
        }));

        // If local Cast (TV) is active on this device, keep the Cast device as active.
        // Only adopt a remote activeDeviceId if that remote device is online AND actively playing
        // (or was already selected by the user), so local playback is never hijacked by an idle peer.
        const remoteActiveId = snapshot.activeDeviceId;
        const remoteActiveOnline = Boolean(
          remoteActiveId &&
            remoteActiveId !== state.selfDeviceId &&
            mapped.some((d) => d.deviceId === remoteActiveId && d.isOnline)
        );
        const remoteIsActivelyPlaying = Boolean(
          remoteActiveOnline &&
            snapshot.playbackState &&
            snapshot.playbackState.deviceId === remoteActiveId &&
            snapshot.playbackState.isPlaying
        );
        const alreadyControllingRemote = Boolean(
          remoteActiveOnline && state.activeDeviceId === remoteActiveId
        );

        const nextActiveId = state.activeCastDevice
          ? state.activeCastDevice.deviceId
          : remoteIsActivelyPlaying || alreadyControllingRemote
            ? remoteActiveId
            : state.selfDeviceId;

        return {
          sonusDevices: mapped,
          trustedDeviceIds: snapshot.trustedDeviceIds ?? state.trustedDeviceIds,
          activeDeviceId: nextActiveId,
          remotePlaybackState:
            snapshot.playbackState && snapshot.playbackState.deviceId !== state.selfDeviceId
              ? snapshot.playbackState
              : state.remotePlaybackState,
        };
      }),

    applyRemotePlaybackState: (incoming) =>
      set((state) => {
        if (incoming.deviceId === state.selfDeviceId) {
          return {};
        }
        const nextActiveId =
          incoming.isActive || incoming.isPlaying
            ? incoming.deviceId
            : state.activeDeviceId;
        return {
          remotePlaybackState: incoming,
          activeDeviceId: state.activeCastDevice ? state.activeCastDevice.deviceId : nextActiveId,
        };
      }),

    setLocalCastDevices: (localCastDevices) => set({ localCastDevices }),

    upsertLocalCastDevice: (device) =>
      set((state) => {
        const idx = state.localCastDevices.findIndex((d) => d.deviceId === device.deviceId);
        if (idx >= 0) {
          const next = [...state.localCastDevices];
          next[idx] = { ...next[idx], ...device, lastSeenAt: Date.now() };
          return { localCastDevices: next };
        }
        return {
          localCastDevices: [...state.localCastDevices, { ...device, lastSeenAt: Date.now() }],
        };
      }),

    removeLocalCastDevice: (deviceId) =>
      set((state) => ({
        localCastDevices: state.localCastDevices.filter((d) => d.deviceId !== deviceId),
        activeCastDevice:
          state.activeCastDevice?.deviceId === deviceId ? null : state.activeCastDevice,
      })),

    setActiveDeviceId: (activeDeviceId) => set({ activeDeviceId }),

    setActiveCastDevice: (activeCastDevice) =>
      set((state) => {
        if (activeCastDevice) {
          return {
            activeCastDevice,
            activeDeviceId: activeCastDevice.deviceId,
          };
        }
        // Only reset activeDeviceId back to self when we are actually exiting a Cast session
        return {
          activeCastDevice: null,
          activeDeviceId: state.activeCastDevice ? state.selfDeviceId : state.activeDeviceId,
        };
      }),

    setPendingPairRequest: (pendingPairRequest) => set({ pendingPairRequest }),
    setScanning: (isScanning) => set({ isScanning }),
    setNotice: (notice) => set({ notice }),
    setError: (error) => set({ error }),

    reset: () =>
      set((state) => ({
        connectionStatus: 'disconnected',
        sonusDevices: [],
        activeDeviceId: state.selfDeviceId,
        activeCastDevice: null,
        remotePlaybackState: null,
        pendingPairRequest: null,
        notice: null,
        error: null,
      })),

    isRemoteMode: () => {
      const s = get();
      if (s.activeCastDevice) {
        return true;
      }
      return Boolean(
        s.activeDeviceId && s.selfDeviceId && s.activeDeviceId !== s.selfDeviceId
      );
    },

    getActiveDevice: () => {
      const s = get();
      if (s.activeCastDevice) {
        return s.activeCastDevice;
      }
      const all = s.getUnifiedDevices();
      return (
        all.find((d) => d.deviceId === s.activeDeviceId) ??
        all.find((d) => d.isCurrentDevice) ??
        null
      );
    },

    getUnifiedDevices: () => {
      const s = get();
      const effectiveActiveId = s.activeCastDevice
        ? s.activeCastDevice.deviceId
        : s.activeDeviceId ?? s.selfDeviceId;

      const selfEntry: ConnectDevice | null = s.selfDeviceId
        ? {
            deviceId: s.selfDeviceId,
            deviceName:
              s.selfDeviceType === 'SONUS_MOBILE' ? 'Ten telefon' : 'Ten komputer',
            type: s.selfDeviceType,
            platform: s.selfDeviceType === 'SONUS_MOBILE' ? 'mobile' : 'desktop',
            isOnline: true,
            isActive: effectiveActiveId === s.selfDeviceId,
            isCurrentDevice: true,
            trusted: true,
            lastSeenAt: Date.now(),
          }
        : null;

      const otherSonus = s.sonusDevices
        .filter((d) => d.deviceId !== s.selfDeviceId && d.isOnline !== false)
        .map((d) => ({
          ...d,
          isOnline: true,
          isCurrentDevice: false,
          isActive: effectiveActiveId === d.deviceId,
        }));

      const castDevices = s.localCastDevices.map((d) => ({
        ...d,
        isOnline: true,
        isCurrentDevice: false,
        isActive: effectiveActiveId === d.deviceId,
      }));

      return [...(selfEntry ? [selfEntry] : []), ...castDevices, ...otherSonus];
    },
  }));
}
