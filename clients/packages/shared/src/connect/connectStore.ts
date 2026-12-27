import { createStore, type StoreApi } from 'zustand/vanilla';
import type {
  ConnectConnectionStatus,
  ConnectMode,
  DiscoveredDevice,
  RemotePlaybackState,
} from './protocol';

export interface ConnectState {
  mode: ConnectMode;
  status: ConnectConnectionStatus;
  isScanning: boolean;
  discoveredDevices: DiscoveredDevice[];
  activeDevice: DiscoveredDevice | null;
  receiverName: string | null;
  sessionToken: string | null;
  remoteState: RemotePlaybackState | null;
  error: string | null;
  notice: string | null;

  setScanning: (scanning: boolean) => void;
  upsertDiscoveredDevice: (
    device: Omit<DiscoveredDevice, 'lastSeenAt'> & { lastSeenAt?: number }
  ) => void;
  removeDiscoveredDevice: (deviceId: string) => void;
  clearDiscoveredDevices: (keepManual?: boolean) => void;

  beginConnecting: (device: DiscoveredDevice) => void;
  setAwaitingApproval: () => void;
  handlePairApproved: (payload: {
    sessionToken: string;
    receiverName: string;
    currentState: RemotePlaybackState;
  }) => void;
  handlePairRejected: (reason: string) => void;

  applyRemoteStateUpdate: (state: RemotePlaybackState) => void;
  applyOptimisticRemotePatch: (patch: Partial<RemotePlaybackState>) => void;
  setMode: (mode: ConnectMode, notice?: string) => void;

  handleConnectionLost: (reason?: string) => void;
  disconnectLocal: (notice?: string) => void;
  setError: (message: string | null) => void;
  clearMessages: () => void;
  reset: () => void;
}

export function createConnectStore(): StoreApi<ConnectState> {
  return createStore<ConnectState>((set) => ({
    mode: 'local',
    status: 'idle',
    isScanning: false,
    discoveredDevices: [],
    activeDevice: null,
    receiverName: null,
    sessionToken: null,
    remoteState: null,
    error: null,
    notice: null,

    setScanning: (isScanning) => set({ isScanning }),

    upsertDiscoveredDevice: (device) => {
      const stamped: DiscoveredDevice = {
        ...device,
        lastSeenAt: device.lastSeenAt ?? Date.now(),
      };
      set((state) => {
        const idx = state.discoveredDevices.findIndex(
          (d) =>
            d.id === stamped.id ||
            (d.host === stamped.host && d.port === stamped.port)
        );
        if (idx >= 0) {
          const next = [...state.discoveredDevices];
          next[idx] = { ...next[idx], ...stamped };
          return { discoveredDevices: next };
        }
        return { discoveredDevices: [...state.discoveredDevices, stamped] };
      });
    },

    removeDiscoveredDevice: (deviceId) =>
      set((state) => ({
        discoveredDevices: state.discoveredDevices.filter((d) => d.id !== deviceId),
      })),

    clearDiscoveredDevices: (keepManual = true) =>
      set((state) => ({
        discoveredDevices: keepManual
          ? state.discoveredDevices.filter((d) => d.source === 'manual')
          : [],
      })),

    beginConnecting: (device) =>
      set({
        activeDevice: device,
        status: 'connecting',
        error: null,
        notice: null,
      }),

    setAwaitingApproval: () =>
      set({
        status: 'awaiting_approval',
        error: null,
      }),

    handlePairApproved: ({ sessionToken, receiverName, currentState }) =>
      set({
        mode: 'remote',
        status: 'connected',
        sessionToken,
        receiverName,
        remoteState: currentState,
        error: null,
        notice: null,
      }),

    handlePairRejected: (reason) =>
      set({
        mode: 'local',
        status: 'rejected',
        activeDevice: null,
        receiverName: null,
        sessionToken: null,
        remoteState: null,
        error: reason,
      }),

    applyRemoteStateUpdate: (remoteState) =>
      set((state) => (state.status === 'connected' ? { remoteState } : state)),

    applyOptimisticRemotePatch: (patch) =>
      set((state) =>
        state.mode === 'remote' && state.remoteState
          ? { remoteState: { ...state.remoteState, ...patch } }
          : state
      ),

    setMode: (mode, notice) =>
      set((state) => ({
        mode,
        notice: notice !== undefined ? notice : state.notice,
      })),

    handleConnectionLost: (reason) =>
      set((state) => {
        const prevName = state.receiverName ?? state.activeDevice?.name;
        const fallbackNotice =
          reason ??
          (prevName
            ? `Utracono połączenie Wi-Fi z „${prevName}”. Powrócono do odtwarzania lokalnego.`
            : 'Utracono połączenie Sonus Connect. Powrócono do odtwarzania lokalnego.');
        return {
          mode: 'local',
          status: 'disconnected',
          activeDevice: null,
          receiverName: null,
          sessionToken: null,
          remoteState: null,
          error: null,
          notice: fallbackNotice,
        };
      }),

    disconnectLocal: (notice) =>
      set({
        mode: 'local',
        status: 'idle',
        activeDevice: null,
        receiverName: null,
        sessionToken: null,
        remoteState: null,
        error: null,
        notice: notice ?? null,
      }),

    setError: (error) =>
      set((state) => ({
        error,
        status: error ? 'error' : state.status,
      })),

    clearMessages: () => set({ error: null, notice: null }),

    reset: () =>
      set({
        mode: 'local',
        status: 'idle',
        isScanning: false,
        discoveredDevices: [],
        activeDevice: null,
        receiverName: null,
        sessionToken: null,
        remoteState: null,
        error: null,
        notice: null,
      }),
  }));
}
