import type { StoreApi } from 'zustand/vanilla';
import type { Track } from '../types';
import type { ConnectState } from './connectStore';
import {
  formatDeviceAddress,
  parseConnectMessage,
  serializeConnectMessage,
  SONUS_CONNECT_PAIR_TIMEOUT_MS,
  type ConnectCommandAction,
  type ConnectCommandMessage,
  type ConnectCommandPayloadMap,
  type ConnectPlatform,
  type ControllerCommandMessage,
  type DiscoveredDevice,
  type HandoffToControllerMessage,
  type PairApprovedMessage,
  type RemotePlaybackState,
} from './protocol';

export interface ConnectDeviceIdentity {
  deviceId: string;
  deviceName: string;
  platform: ConnectPlatform;
  userId?: string;
}

export interface SonusConnectClientOptions {
  store: StoreApi<ConnectState>;
  pairTimeoutMs?: number;
  onUnexpectedDisconnect?: (reason: string) => void;
  onHandoffToController?: (msg: HandoffToControllerMessage) => void;
  onReclaimToDesktop?: () => void;
  onControllerCommand?: (msg: ControllerCommandMessage) => void;
}

/**
 * WebSocket controller client for Sonus Connect (LAN / Wi-Fi).
 * Works in both React Native and Web/Electron runtimes using the standard global WebSocket.
 */
export class SonusConnectClient {
  private readonly store: StoreApi<ConnectState>;
  private readonly pairTimeoutMs: number;
  private readonly onUnexpectedDisconnect?: (reason: string) => void;
  private onHandoffToController?: (msg: HandoffToControllerMessage) => void;
  private onReclaimToDesktop?: () => void;
  private onControllerCommand?: (msg: ControllerCommandMessage) => void;

  private socket: WebSocket | null = null;
  private intentionalClose = false;
  private pairTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingConnectResolve: ((msg: PairApprovedMessage) => void) | null = null;
  private pendingConnectReject: ((err: Error) => void) | null = null;

  constructor(options: SonusConnectClientOptions) {
    this.store = options.store;
    this.pairTimeoutMs = options.pairTimeoutMs ?? SONUS_CONNECT_PAIR_TIMEOUT_MS;
    this.onUnexpectedDisconnect = options.onUnexpectedDisconnect;
    this.onHandoffToController = options.onHandoffToController;
    this.onReclaimToDesktop = options.onReclaimToDesktop;
    this.onControllerCommand = options.onControllerCommand;
  }

  setBidirectionalHandlers(handlers: {
    onHandoffToController?: (msg: HandoffToControllerMessage) => void;
    onReclaimToDesktop?: () => void;
    onControllerCommand?: (msg: ControllerCommandMessage) => void;
  }): void {
    this.onHandoffToController = handlers.onHandoffToController;
    this.onReclaimToDesktop = handlers.onReclaimToDesktop;
    this.onControllerCommand = handlers.onControllerCommand;
  }

  /**
   * True whenever the WebSocket link to the desktop is open & authenticated
   * (whether playback is currently on Desktop or locally on this Phone).
   */
  isSocketLinked(): boolean {
    return (
      this.socket !== null &&
      this.socket.readyState === WebSocket.OPEN &&
      this.store.getState().status === 'connected' &&
      Boolean(this.store.getState().sessionToken)
    );
  }

  isConnected(): boolean {
    return this.isSocketLinked() && this.store.getState().mode === 'remote';
  }

  connect(
    device: DiscoveredDevice,
    identity: ConnectDeviceIdentity
  ): Promise<PairApprovedMessage> {
    this.teardownSocket(true);
    this.store.getState().beginConnecting(device);

    const address = formatDeviceAddress(device.host, device.port);
    const wsUrl = `ws://${address}`;

    return new Promise<PairApprovedMessage>((resolve, reject) => {
      this.intentionalClose = false;
      this.pendingConnectResolve = resolve;
      this.pendingConnectReject = reject;

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : `Nieprawidłowy adres połączenia: ${wsUrl}`;
        this.store.getState().setError(message);
        this.clearPendingPromise();
        reject(new Error(message));
        return;
      }

      this.socket = ws;

      this.pairTimer = setTimeout(() => {
        if (this.pendingConnectReject) {
          const timeoutMsg = `Upłynął czas oczekiwania na zezwolenie na urządzeniu „${device.name}”.`;
          this.store.getState().handlePairRejected(timeoutMsg);
          const rej = this.pendingConnectReject;
          this.clearPendingPromise();
          this.teardownSocket(true);
          rej(new Error(timeoutMsg));
        }
      }, this.pairTimeoutMs);

      ws.onopen = () => {
        if (this.socket !== ws) {
          return;
        }
        this.store.getState().setAwaitingApproval();
        this.sendRaw(
          serializeConnectMessage({
            type: 'PAIR_REQUEST',
            deviceId: identity.deviceId,
            deviceName: identity.deviceName,
            platform: identity.platform,
            ...(identity.userId ? { userId: identity.userId } : {}),
          })
        );
      };

      ws.onmessage = (event) => {
        if (this.socket !== ws || typeof event.data !== 'string') {
          return;
        }
        const msg = parseConnectMessage(event.data);
        if (!msg) {
          return;
        }

        switch (msg.type) {
          case 'PAIR_APPROVED': {
            this.clearPairTimer();
            this.store.getState().handlePairApproved({
              sessionToken: msg.sessionToken,
              receiverName: msg.receiverName,
              currentState: msg.currentState,
            });
            const res = this.pendingConnectResolve;
            this.clearPendingPromise();
            res?.(msg);
            break;
          }

          case 'PAIR_REJECTED': {
            this.clearPairTimer();
            this.store.getState().handlePairRejected(msg.reason);
            const rej = this.pendingConnectReject;
            this.clearPendingPromise();
            this.teardownSocket(true);
            rej?.(new Error(msg.reason));
            break;
          }

          case 'STATE_UPDATE': {
            const { type: _ignored, ...playbackState } = msg;
            this.store.getState().applyRemoteStateUpdate(playbackState);
            break;
          }

          case 'DISCONNECT': {
            const reason =
              msg.reason ??
              `Odbiornik „${this.store.getState().receiverName ?? device.name}” zakończył sesję.`;
            this.teardownSocket(true);
            this.store.getState().handleConnectionLost(reason);
            this.onUnexpectedDisconnect?.(reason);
            break;
          }

          case 'HANDOFF_TO_CONTROLLER': {
            this.onHandoffToController?.(msg);
            break;
          }

          case 'RECLAIM_TO_DESKTOP': {
            this.onReclaimToDesktop?.();
            break;
          }

          case 'CONTROLLER_COMMAND': {
            this.onControllerCommand?.(msg);
            break;
          }

          default:
            break;
        }
      };

      ws.onerror = () => {
        if (this.socket !== ws) {
          return;
        }
        if (this.pendingConnectReject) {
          const msg = `Nie udało się połączyć z ${address}. Sprawdź, czy oba urządzenia są w tej samej sieci Wi-Fi.`;
          this.clearPairTimer();
          this.store.getState().setError(msg);
          const rej = this.pendingConnectReject;
          this.clearPendingPromise();
          this.teardownSocket(true);
          rej(new Error(msg));
        }
      };

      ws.onclose = () => {
        if (this.socket !== ws) {
          return;
        }
        this.clearPairTimer();
        const wasIntentional = this.intentionalClose;
        this.socket = null;

        if (this.pendingConnectReject) {
          const msg = `Połączenie z „${device.name}” zostało zamknięte przed zakończeniem parowania.`;
          this.store.getState().setError(msg);
          const rej = this.pendingConnectReject;
          this.clearPendingPromise();
          rej(new Error(msg));
          return;
        }

        if (!wasIntentional && this.store.getState().status === 'connected') {
          const wasRemote = this.store.getState().mode === 'remote';
          const receiver = this.store.getState().receiverName ?? device.name;
          if (wasRemote) {
            const reason = `Utracono połączenie Wi-Fi z „${receiver}”. Przełączono z powrotem na tryb lokalny.`;
            this.store.getState().handleConnectionLost(reason);
            this.onUnexpectedDisconnect?.(reason);
          } else {
            this.store.getState().disconnectLocal();
          }
        }
      };
    });
  }

  sendCommand<A extends ConnectCommandAction>(
    action: A,
    payload?: ConnectCommandPayloadMap[A]
  ): boolean {
    const state = this.store.getState();
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (state.status !== 'connected' || !state.sessionToken) {
      return false;
    }

    const message = {
      type: 'COMMAND',
      sessionToken: state.sessionToken,
      action,
      ...(payload !== undefined ? { payload } : {}),
    } as ConnectCommandMessage;

    return this.sendRaw(serializeConnectMessage(message));
  }

  sendControllerStateUpdate(
    playbackState: RemotePlaybackState,
    activeOnController: boolean
  ): boolean {
    const state = this.store.getState();
    if (
      !this.socket ||
      this.socket.readyState !== WebSocket.OPEN ||
      state.status !== 'connected' ||
      !state.sessionToken
    ) {
      return false;
    }

    return this.sendRaw(
      serializeConnectMessage({
        type: 'CONTROLLER_STATE_UPDATE',
        sessionToken: state.sessionToken,
        activeOnController,
        ...playbackState,
      })
    );
  }

  playTrack(sonusId: string, positionMs?: number, track?: Track): boolean {
    return this.sendCommand('PLAY_TRACK', { sonusId, positionMs, track });
  }

  pause(): boolean {
    this.store.getState().applyOptimisticRemotePatch({ isPlaying: false });
    return this.sendCommand('PAUSE');
  }

  resume(): boolean {
    this.store.getState().applyOptimisticRemotePatch({ isPlaying: true });
    return this.sendCommand('RESUME');
  }

  seek(positionMs: number): boolean {
    const clamped = Math.max(0, Math.round(positionMs));
    this.store.getState().applyOptimisticRemotePatch({ positionMs: clamped });
    return this.sendCommand('SEEK', { positionMs: clamped });
  }

  next(): boolean {
    return this.sendCommand('NEXT');
  }

  prev(): boolean {
    return this.sendCommand('PREV');
  }

  setVolume(volume: number): boolean {
    const clamped = Math.min(1, Math.max(0, volume));
    this.store.getState().applyOptimisticRemotePatch({ volume: clamped });
    return this.sendCommand('SET_VOLUME', { volume: clamped });
  }

  syncQueue(
    queue: Track[],
    currentIndex?: number,
    autoPlay?: boolean,
    positionMs?: number
  ): boolean {
    return this.sendCommand('SYNC_QUEUE', {
      queue,
      currentIndex,
      autoPlay,
      positionMs,
    });
  }

  castToTv(deviceId: string): boolean {
    return this.sendCommand('CAST_TO_TV', { deviceId });
  }

  stopCast(): boolean {
    return this.sendCommand('STOP_CAST');
  }

  refreshRemoteDevices(): boolean {
    return this.sendCommand('REFRESH_DEVICES');
  }

  disconnect(reason?: string): void {
    const token = this.store.getState().sessionToken;
    if (token && this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.sendRaw(
        serializeConnectMessage({
          type: 'DISCONNECT',
          sessionToken: token,
          reason,
        })
      );
    }
    this.teardownSocket(true);
    this.store.getState().disconnectLocal(reason);
  }

  private sendRaw(serialized: string): boolean {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.socket.send(serialized);
      return true;
    } catch {
      return false;
    }
  }

  private teardownSocket(intentional: boolean): void {
    this.clearPairTimer();
    this.intentionalClose = intentional;
    const ws = this.socket;
    this.socket = null;
    if (ws) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (
          ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING
        ) {
          ws.close();
        }
      } catch {
        // Ignore close errors during teardown
      }
    }
  }

  private clearPairTimer(): void {
    if (this.pairTimer !== null) {
      clearTimeout(this.pairTimer);
      this.pairTimer = null;
    }
  }

  private clearPendingPromise(): void {
    this.pendingConnectResolve = null;
    this.pendingConnectReject = null;
  }
}
