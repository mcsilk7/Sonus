import type { SonusApiClient } from '../api/client';
import type {
  ConnectCommandAction,
  ConnectCommandMessage,
  ConnectConnectionStatus,
  ConnectDeviceType,
  PlaybackStateSnapshot,
  SessionDevicesSnapshot,
} from './types';

export interface StompConnectIdentity {
  deviceId: string;
  deviceName: string;
  type: ConnectDeviceType;
  platform: string;
  capabilities?: string[];
  trustedDeviceIds?: string[];
}

export interface StompConnectClientCallbacks {
  onStatusChange?: (status: ConnectConnectionStatus) => void;
  onDevicesSnapshot?: (snapshot: SessionDevicesSnapshot) => void;
  onCommand?: (command: ConnectCommandMessage) => void;
  onPlaybackState?: (state: PlaybackStateSnapshot) => void;
}

interface ParsedStompFrame {
  command: string;
  headers: Record<string, string>;
  body: string;
}

const HEARTBEAT_INTERVAL_MS = 15_000;
const BASE_RECONNECT_MS = 1_500;
const MAX_RECONNECT_MS = 15_000;

function encodeStompFrame(
  command: string,
  headers: Record<string, string> = {},
  body = ''
): string {
  const lines = [command];
  for (const [k, v] of Object.entries(headers)) {
    lines.push(`${k}:${v}`);
  }
  return `${lines.join('\n')}\n\n${body}\0`;
}

function parseStompFrames(raw: string): ParsedStompFrame[] {
  const frames: ParsedStompFrame[] = [];
  const chunks = raw.split('\0');
  for (const chunk of chunks) {
    const cleaned = chunk.replace(/^\r?\n+/, '');
    if (!cleaned) {
      continue;
    }
    const separatorIdx = cleaned.indexOf('\n\n');
    const crlfIdx = cleaned.indexOf('\r\n\r\n');
    let headerPart: string;
    let bodyPart = '';

    if (separatorIdx >= 0 && (crlfIdx < 0 || separatorIdx < crlfIdx)) {
      headerPart = cleaned.slice(0, separatorIdx);
      bodyPart = cleaned.slice(separatorIdx + 2);
    } else if (crlfIdx >= 0) {
      headerPart = cleaned.slice(0, crlfIdx);
      bodyPart = cleaned.slice(crlfIdx + 4);
    } else {
      headerPart = cleaned;
    }

    const lines = headerPart.split(/\r?\n/);
    const command = lines[0]?.trim();
    if (!command) {
      continue;
    }

    const headers: Record<string, string> = {};
    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i];
      const colon = line.indexOf(':');
      if (colon > 0) {
        const key = line.slice(0, colon).trim().toLowerCase();
        const value = line.slice(colon + 1).trim();
        headers[key] = value;
      }
    }
    frames.push({ command, headers, body: bodyPart });
  }
  return frames;
}

/**
 * Lightweight, zero-dependency STOMP 1.2 client over native WebSocket.
 * Works identically in Electron Renderer, Browser, and React Native (Android/iOS).
 */
export class StompConnectClient {
  private readonly apiClient: SonusApiClient;
  private readonly callbacks: StompConnectClientCallbacks;

  private identity: StompConnectIdentity | null = null;
  private socket: WebSocket | null = null;
  private status: ConnectConnectionStatus = 'disconnected';
  private shouldStayConnected = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private subCounter = 0;

  constructor(apiClient: SonusApiClient, callbacks: StompConnectClientCallbacks = {}) {
    this.apiClient = apiClient;
    this.callbacks = callbacks;
  }

  getStatus(): ConnectConnectionStatus {
    return this.status;
  }

  getIdentity(): StompConnectIdentity | null {
    return this.identity;
  }

  isConnected(): boolean {
    return (
      this.status === 'connected' &&
      this.socket !== null &&
      this.socket.readyState === WebSocket.OPEN
    );
  }

  start(identity: StompConnectIdentity): void {
    this.identity = identity;
    this.shouldStayConnected = true;
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    void this.openSocket();
  }

  stop(): void {
    this.shouldStayConnected = false;
    this.clearReconnectTimer();
    this.clearHeartbeatTimer();
    this.teardownSocket(true);
    this.setStatus('disconnected');
  }

  reconnectNow(): void {
    if (!this.shouldStayConnected || !this.identity) {
      return;
    }
    if (this.isConnected()) {
      this.sendHeartbeat();
      return;
    }
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    void this.openSocket();
  }

  sendCommand(
    targetDeviceId: string,
    action: ConnectCommandAction,
    payload: Record<string, unknown> = {}
  ): boolean {
    if (!this.identity) {
      return false;
    }
    const msg: ConnectCommandMessage = {
      fromDeviceId: this.identity.deviceId,
      targetDeviceId,
      action,
      payload,
      timestamp: Date.now(),
    };
    return this.sendStompJson('/app/connect/command', msg);
  }

  transferPlayback(
    targetDeviceId: string,
    snapshot: Omit<PlaybackStateSnapshot, 'deviceId'>
  ): boolean {
    return this.sendCommand(targetDeviceId, 'TRANSFER_PLAYBACK', {
      currentTrack: snapshot.currentTrack,
      positionMs: Math.max(0, Math.round(snapshot.positionMs)),
      durationMs: Math.max(0, Math.round(snapshot.durationMs)),
      isPlaying: snapshot.isPlaying,
      volume: snapshot.volume,
      queue: snapshot.queue,
      currentIndex: snapshot.currentIndex ?? 0,
      repeatMode: snapshot.repeatMode ?? 'OFF',
      shuffle: Boolean(snapshot.shuffle),
      autoplayEnabled: snapshot.autoplayEnabled ?? true,
    });
  }

  publishPlaybackState(state: Omit<PlaybackStateSnapshot, 'deviceId'>): boolean {
    if (!this.identity) {
      return false;
    }
    const payload: PlaybackStateSnapshot = {
      ...state,
      deviceId: this.identity.deviceId,
      positionMs: Math.max(0, Math.round(state.positionMs)),
      durationMs: Math.max(0, Math.round(state.durationMs)),
      updatedAt: Date.now(),
    };
    return this.sendStompJson('/app/connect/state', payload);
  }

  trustDevice(deviceId: string, trusted = true): boolean {
    return this.sendStompJson('/app/connect/trust', { deviceId, trusted });
  }

  sendHeartbeat(): void {
    if (!this.isConnected() || !this.identity) {
      return;
    }
    try {
      this.socket?.send('\n');
      this.sendStompJson('/app/connect/heartbeat', {
        deviceId: this.identity.deviceId,
      });
    } catch {
      // Socket close handler will schedule reconnect
    }
  }

  private async openSocket(): Promise<void> {
    if (!this.shouldStayConnected || !this.identity) {
      return;
    }

    this.teardownSocket(false);
    this.setStatus('connecting');

    const tokens = await this.apiClient.getStoredTokens();
    if (!tokens?.accessToken) {
      this.setStatus('disconnected');
      this.scheduleReconnect();
      return;
    }

    const wsUrl = this.apiClient.getConnectWebSocketUrl();
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      this.setStatus('disconnected');
      this.scheduleReconnect();
      return;
    }

    this.socket = ws;

    ws.onopen = () => {
      if (this.socket !== ws) {
        return;
      }
      const connectFrame = encodeStompFrame('CONNECT', {
        'accept-version': '1.2',
        'heart-beat': `${HEARTBEAT_INTERVAL_MS},${HEARTBEAT_INTERVAL_MS}`,
        Authorization: `Bearer ${tokens.accessToken}`,
      });
      try {
        ws.send(connectFrame);
      } catch {
        this.teardownSocket(false);
        this.scheduleReconnect();
      }
    };

    ws.onmessage = (event) => {
      if (this.socket !== ws || typeof event.data !== 'string') {
        return;
      }
      const frames = parseStompFrames(event.data);
      for (const frame of frames) {
        this.handleStompFrame(frame);
      }
    };

    ws.onerror = () => {
      // Let onclose drive reconnect
    };

    ws.onclose = () => {
      if (this.socket !== ws) {
        return;
      }
      this.socket = null;
      this.clearHeartbeatTimer();
      this.setStatus('disconnected');
      if (this.shouldStayConnected) {
        this.scheduleReconnect();
      }
    };
  }

  private handleStompFrame(frame: ParsedStompFrame): void {
    switch (frame.command) {
      case 'CONNECTED': {
        this.reconnectAttempts = 0;
        this.setStatus('connected');
        this.subscribeAll();
        this.registerSelf();
        this.startHeartbeatTimer();
        break;
      }
      case 'MESSAGE': {
        const destination = frame.headers['destination'] ?? '';
        if (!frame.body) {
          return;
        }
        try {
          const parsed = JSON.parse(frame.body) as unknown;
          if (destination.endsWith('/queue/connect/devices')) {
            this.callbacks.onDevicesSnapshot?.(parsed as SessionDevicesSnapshot);
          } else if (destination.endsWith('/queue/connect/commands')) {
            this.callbacks.onCommand?.(parsed as ConnectCommandMessage);
          } else if (destination.endsWith('/queue/connect/state')) {
            this.callbacks.onPlaybackState?.(parsed as PlaybackStateSnapshot);
          }
        } catch {
          // Ignore malformed JSON frames
        }
        break;
      }
      case 'ERROR': {
        this.teardownSocket(false);
        this.setStatus('disconnected');
        if (this.shouldStayConnected) {
          this.scheduleReconnect();
        }
        break;
      }
      default:
        break;
    }
  }

  private subscribeAll(): void {
    this.sendSubscribe('/user/queue/connect/devices');
    this.sendSubscribe('/user/queue/connect/commands');
    this.sendSubscribe('/user/queue/connect/state');
  }

  private sendSubscribe(destination: string): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    this.subCounter += 1;
    this.socket.send(
      encodeStompFrame('SUBSCRIBE', {
        id: `sub-${this.subCounter}`,
        destination,
      })
    );
  }

  private registerSelf(): void {
    if (!this.identity) {
      return;
    }
    this.sendStompJson('/app/connect/register', {
      deviceId: this.identity.deviceId,
      deviceName: this.identity.deviceName,
      type: this.identity.type,
      platform: this.identity.platform,
      capabilities: this.identity.capabilities ?? ['audio'],
      trustedDeviceIds: this.identity.trustedDeviceIds ?? [],
    });
  }

  private sendStompJson(destination: string, payload: unknown): boolean {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      const body = JSON.stringify(payload);
      this.socket.send(
        encodeStompFrame(
          'SEND',
          {
            destination,
            'content-type': 'application/json',
          },
          body
        )
      );
      return true;
    } catch {
      return false;
    }
  }

  private startHeartbeatTimer(): void {
    this.clearHeartbeatTimer();
    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat();
    }, HEARTBEAT_INTERVAL_MS);
  }

  private clearHeartbeatTimer(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldStayConnected || this.reconnectTimer) {
      return;
    }
    const delay = Math.min(
      MAX_RECONNECT_MS,
      BASE_RECONNECT_MS * Math.pow(1.6, this.reconnectAttempts)
    );
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openSocket();
    }, Math.round(delay));
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private teardownSocket(sendDisconnect: boolean): void {
    const ws = this.socket;
    this.socket = null;
    if (!ws) {
      return;
    }
    try {
      if (sendDisconnect && ws.readyState === WebSocket.OPEN) {
        ws.send(encodeStompFrame('DISCONNECT'));
      }
      ws.close(1000, 'Client disconnect');
    } catch {
      // Ignore close errors
    }
  }

  private setStatus(next: ConnectConnectionStatus): void {
    if (this.status !== next) {
      this.status = next;
      this.callbacks.onStatusChange?.(next);
    }
  }
}
