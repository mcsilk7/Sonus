import { createStore, type StoreApi } from 'zustand/vanilla';
import type { StompConnectClient } from './stompConnectClient';
import type {
  ConnectCommandAction,
  ConnectConnectionStatus,
  ConnectDevice,
  ConnectDevicesMessage,
  ConnectDeviceType,
  ConnectSessionState,
  ConnectStateResponse,
  ConnectStateUpdatePayload,
} from './types';

/**
 * Generates an RFC 4122 UUIDv4 string without relying on Node-only APIs
 * (works identically in Electron, Browser, and React Native Hermes).
 */
export function generateDeviceUuid(): string {
  if (typeof globalThis !== 'undefined') {
    const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
    if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
      return cryptoObj.randomUUID();
    }
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      cryptoObj.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
      return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex
        .slice(6, 8)
        .join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
    }
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Smoothly interpolates `positionMs` on remote controllers between 10s sync updates
 * using `updatedAt` and `isPlaying`, avoiding network spam.
 */
export function computeInterpolatedPositionMs(
  state: ConnectSessionState | null,
  nowMs: number = Date.now()
): number {
  if (!state) {
    return 0;
  }
  const base = Math.max(0, state.positionMs || 0);
  if (!state.isPlaying || !state.updatedAt) {
    return base;
  }
  const elapsed = Math.max(0, nowMs - state.updatedAt);
  const next = base + elapsed;
  if (state.durationMs > 0) {
    return Math.min(state.durationMs, next);
  }
  return next;
}

function computeIsActiveDevice(
  myDeviceId: string | null,
  activeDeviceId: string | null
): boolean {
  if (!myDeviceId) {
    return true;
  }
  // When no device is active yet, this device can play locally immediately
  return activeDeviceId === null || activeDeviceId === myDeviceId;
}

function computeIsRemoteControlling(
  myDeviceId: string | null,
  activeDeviceId: string | null
): boolean {
  return Boolean(myDeviceId && activeDeviceId && activeDeviceId !== myDeviceId);
}

export interface ConnectStoreState {
  /** Persistent UUID generated once per device */
  myDeviceId: string | null;
  myDeviceName: string;
  myDeviceType: ConnectDeviceType;
  myPlatform: string;

  connectionStatus: ConnectConnectionStatus;
  devices: ConnectDevice[];
  activeDeviceId: string | null;
  /** True when this device owns local playback (or no other device is active) */
  isActiveDevice: boolean;
  /** True when another online device owns playback and this device acts as a remote */
  isRemoteControlling: boolean;
  /** Latest session state synced from Redis / Spring STOMP Hub */
  remoteState: ConnectSessionState | null;
  notice: string | null;

  // Store lifecycle & client binding
  attachClient: (client: StompConnectClient | null) => void;
  setIdentity: (
    deviceId: string,
    name: string,
    type: ConnectDeviceType,
    platform?: string
  ) => void;
  setConnectionStatus: (status: ConnectConnectionStatus) => void;
  applyConnectStateResponse: (response: ConnectStateResponse) => void;
  applyDevicesMessage: (message: ConnectDevicesMessage) => void;
  applySessionState: (state: ConnectSessionState) => void;
  setActiveDeviceId: (deviceId: string | null) => void;
  setNotice: (notice: string | null) => void;
  reset: () => void;

  // High-level actions
  transferPlayback: (
    targetDeviceId: string,
    snapshot?: ConnectStateUpdatePayload | null
  ) => boolean;
  sendCommand: (
    action: ConnectCommandAction,
    payload?: Record<string, unknown>,
    targetDeviceId?: string | null
  ) => boolean;
  publishState: (state: ConnectStateUpdatePayload) => boolean;
  refreshState: () => void;

  // Selectors / derived helpers
  getActiveDevice: () => ConnectDevice | null;
  getOrderedDevices: () => ConnectDevice[];
}

export function createConnectStore(): StoreApi<ConnectStoreState> {
  let boundClient: StompConnectClient | null = null;

  const mapDevices = (
    rawDevices: ConnectDevice[],
    myDeviceId: string | null,
    activeDeviceId: string | null
  ): ConnectDevice[] =>
    (rawDevices ?? []).map((d) => ({
      ...d,
      isCurrentDevice: Boolean(myDeviceId && d.deviceId === myDeviceId),
      isActive: Boolean(activeDeviceId && d.deviceId === activeDeviceId),
    }));

  return createStore<ConnectStoreState>((set, get) => ({
    myDeviceId: null,
    myDeviceName: 'Sonus',
    myDeviceType: 'DESKTOP',
    myPlatform: 'unknown',

    connectionStatus: 'disconnected',
    devices: [],
    activeDeviceId: null,
    isActiveDevice: true,
    isRemoteControlling: false,
    remoteState: null,
    notice: null,

    attachClient: (client) => {
      boundClient = client;
    },

    setIdentity: (deviceId, name, type, platform = 'unknown') =>
      set((state) => ({
        myDeviceId: deviceId,
        myDeviceName: name,
        myDeviceType: type,
        myPlatform: platform,
        isActiveDevice: computeIsActiveDevice(deviceId, state.activeDeviceId),
        isRemoteControlling: computeIsRemoteControlling(deviceId, state.activeDeviceId),
        devices: mapDevices(state.devices, deviceId, state.activeDeviceId),
      })),

    setConnectionStatus: (connectionStatus) =>
      set((state) => {
        if (connectionStatus === 'disconnected' && state.isRemoteControlling) {
          // If network drops, keep remoteState visible for reconnect but reflect disconnected status
          return { connectionStatus };
        }
        return { connectionStatus };
      }),

    applyConnectStateResponse: (response) =>
      set((state) => {
        const rawSession = response.session ?? null;
        const session = rawSession
          ? {
              ...rawSession,
              positionMs: computeInterpolatedPositionMs(
                rawSession,
                response.updatedAt || Date.now()
              ),
              updatedAt: Date.now(),
            }
          : null;
        const nextActiveId = session?.activeDeviceId ?? null;
        const mapped = mapDevices(response.devices ?? [], state.myDeviceId, nextActiveId);
        return {
          devices: mapped,
          activeDeviceId: nextActiveId,
          isActiveDevice: computeIsActiveDevice(state.myDeviceId, nextActiveId),
          isRemoteControlling: computeIsRemoteControlling(state.myDeviceId, nextActiveId),
          remoteState: session,
        };
      }),

    applyDevicesMessage: (message) =>
      set((state) => {
        const nextActiveId = message.activeDeviceId ?? null;
        const mapped = mapDevices(message.devices ?? [], state.myDeviceId, nextActiveId);
        return {
          devices: mapped,
          activeDeviceId: nextActiveId,
          isActiveDevice: computeIsActiveDevice(state.myDeviceId, nextActiveId),
          isRemoteControlling: computeIsRemoteControlling(state.myDeviceId, nextActiveId),
        };
      }),

    applySessionState: (incoming) =>
      set((state) => {
        const nextActiveId = incoming.activeDeviceId ?? null;
        const stamped: ConnectSessionState = {
          ...incoming,
          // Anchor updatedAt to local wall clock on receipt to neutralize clock skew between devices
          updatedAt: Date.now(),
        };
        return {
          remoteState: stamped,
          activeDeviceId: nextActiveId,
          isActiveDevice: computeIsActiveDevice(state.myDeviceId, nextActiveId),
          isRemoteControlling: computeIsRemoteControlling(state.myDeviceId, nextActiveId),
          devices: mapDevices(state.devices, state.myDeviceId, nextActiveId),
        };
      }),

    setActiveDeviceId: (activeDeviceId) =>
      set((state) => ({
        activeDeviceId,
        isActiveDevice: computeIsActiveDevice(state.myDeviceId, activeDeviceId),
        isRemoteControlling: computeIsRemoteControlling(state.myDeviceId, activeDeviceId),
        devices: mapDevices(state.devices, state.myDeviceId, activeDeviceId),
      })),

    setNotice: (notice) => set({ notice }),

    reset: () =>
      set((state) => ({
        connectionStatus: 'disconnected',
        devices: [],
        activeDeviceId: null,
        isActiveDevice: true,
        isRemoteControlling: false,
        remoteState: null,
        notice: null,
        myDeviceId: state.myDeviceId,
      })),

    transferPlayback: (targetDeviceId, snapshot) => {
      if (!boundClient) {
        return false;
      }
      // Optimistically update activeDeviceId for snappy UI feedback
      set((state) => ({
        activeDeviceId: targetDeviceId,
        isActiveDevice: computeIsActiveDevice(state.myDeviceId, targetDeviceId),
        isRemoteControlling: computeIsRemoteControlling(state.myDeviceId, targetDeviceId),
        devices: mapDevices(state.devices, state.myDeviceId, targetDeviceId),
      }));
      return boundClient.transferPlayback(targetDeviceId, snapshot);
    },

    sendCommand: (action, payload = {}, targetDeviceId) => {
      if (!boundClient) {
        return false;
      }
      const target = targetDeviceId ?? get().activeDeviceId;
      return boundClient.sendCommand(action, payload, target);
    },

    publishState: (state) => {
      if (!boundClient || !boundClient.isConnected()) {
        return false;
      }
      return boundClient.publishState(state);
    },

    refreshState: () => {
      boundClient?.refreshState();
    },

    getActiveDevice: () => {
      const s = get();
      const ordered = s.getOrderedDevices();
      if (s.activeDeviceId) {
        const match = ordered.find((d) => d.deviceId === s.activeDeviceId);
        if (match) {
          return match;
        }
      }
      return ordered.find((d) => d.isCurrentDevice) ?? null;
    },

    getOrderedDevices: () => {
      const s = get();
      const effectiveActiveId = s.activeDeviceId ?? s.myDeviceId;

      const selfEntry: ConnectDevice | null = s.myDeviceId
        ? {
            deviceId: s.myDeviceId,
            name:
              s.myDeviceType === 'MOBILE'
                ? 'Ten telefon'
                : s.myDeviceType === 'TV'
                  ? 'Ten telewizor'
                  : 'Ten komputer',
            type: s.myDeviceType,
            platform: s.myPlatform,
            isActive: effectiveActiveId === s.myDeviceId,
            isCurrentDevice: true,
            lastSeenAt: Date.now(),
          }
        : null;

      const others = s.devices
        .filter((d) => d.deviceId !== s.myDeviceId)
        .map((d) => ({
          ...d,
          isCurrentDevice: false,
          isActive: effectiveActiveId === d.deviceId,
        }));

      return [...(selfEntry ? [selfEntry] : []), ...others];
    },
  }));
}

export const connectStore = createConnectStore();
