import type { SonusApiClient } from '../api/client';
import type { ImportJobResponse } from '../types';
import type {
  ConnectCommandAction,
  ConnectCommandMessage,
  ConnectConnectionStatus,
  ConnectDevicesMessage,
  ConnectDeviceType,
  ConnectSessionState,
  ConnectStateResponse,
  ConnectStateUpdatePayload,
} from './types';

export interface StompConnectIdentity {
  deviceId: string;
  name: string;
  type: ConnectDeviceType;
  platform: string;
}

export interface StompConnectClientCallbacks {
  onStatusChange?: (status: ConnectConnectionStatus) => void;
  onInitialState?: (response: ConnectStateResponse) => void;
  onDevicesMessage?: (message: ConnectDevicesMessage) => void;
  onSessionState?: (state: ConnectSessionState) => void;
  onCommand?: (command: ConnectCommandMessage) => void;
  onImportUpdate?: (job: ImportJobResponse) => void;
}

interface ParsedStompFrame {
  command: string;
  headers: Record<string, string>;
  body: string;
}

const HEARTBEAT_INTERVAL_MS = 15_000;
const BASE_RECONNECT_MS = 1_500;
const MAX_RECONNECT_MS = 15_000;

function isReactNativeRuntime(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof (navigator as { product?: string }).product === 'string' &&
    (navigator as { product?: string }).product === 'ReactNative'
  );
}

/**
 * Pure JS UTF-8 encoder (no dependency on global TextEncoder, safe in Hermes/Android/iOS).
 */
function utf8Encode(input: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const cp =
        (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) -
        0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

function encodeStompFrameString(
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

/**
 * Encodes a STOMP 1.2 frame as raw UTF-8 bytes terminated by a true 0x00 NUL byte.
 * Required on React Native Android where WebSocket text frames containing '\0' are mangled
 * into invalid Modified UTF-8 (0xC0 0x80) by JNI and rejected by Tomcat with close code 1007.
 */
function encodeStompFrameBytes(
  command: string,
  headers: Record<string, string> = {},
  body = ''
): Uint8Array {
  const bodyBytes = body.length > 0 ? utf8Encode(body) : null;
  const finalHeaders: Record<string, string> = { ...headers };
  if (bodyBytes && !('content-length' in finalHeaders)) {
    finalHeaders['content-length'] = String(bodyBytes.length);
  }
  const lines = [command];
  for (const [k, v] of Object.entries(finalHeaders)) {
    lines.push(`${k}:${v}`);
  }
  const headerBytes = utf8Encode(`${lines.join('\n')}\n\n`);
  const totalLen = headerBytes.length + (bodyBytes ? bodyBytes.length : 0) + 1;
  const frame = new Uint8Array(totalLen);
  frame.set(headerBytes, 0);
  if (bodyBytes) {
    frame.set(bodyBytes, headerBytes.length);
  }
  frame[totalLen - 1] = 0x00;
  return frame;
}

function sendWebSocketFrame(
  ws: WebSocket,
  command: string,
  headers: Record<string, string> = {},
  body = ''
): void {
  if (isReactNativeRuntime()) {
    ws.send(encodeStompFrameBytes(command, headers, body));
  } else {
    ws.send(encodeStompFrameString(command, headers, body));
  }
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
 * Sonus Connect 2.0 (Cloud Session Hub) — zero-dependency STOMP 1.2 client over WebSocket.
 * Works across Wi-Fi and LTE on Electron Desktop, Browser, React Native (Android/iOS), and TV.
 */
export class StompConnectClient {
  private readonly apiClient: SonusApiClient;
  private readonly callbacks: StompConnectClientCallbacks;

  private identity: StompConnectIdentity | null = null;
  private socket: WebSocket | null = null;
  private status: ConnectConnectionStatus = 'disconnected';
  private shouldStayConnected = false;
  private openGeneration = 0;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private postConnectTimers: Array<ReturnType<typeof setTimeout>> = [];
  private readonly subIds = {
    devices: 'sub-devices',
    commands: 'sub-commands',
    state: 'sub-state',
    imports: 'sub-imports',
  };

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

  updateIdentityName(name: string): void {
    if (!this.identity || !name.trim() || this.identity.name === name.trim()) {
      return;
    }
    this.identity = { ...this.identity, name: name.trim() };
    if (this.isConnected()) {
      this.registerSelf();
    }
  }

  stop(): void {
    this.shouldStayConnected = false;
    this.openGeneration += 1;
    this.clearReconnectTimer();
    this.clearHeartbeatTimer();
    this.clearPostConnectTimers();
    this.teardownSocket(true);
    this.setStatus('disconnected');
  }

  reconnectNow(): void {
    if (!this.shouldStayConnected || !this.identity) {
      return;
    }
    if (this.isConnected()) {
      this.sendHeartbeat();
      this.registerSelf();
      void this.fetchStateSnapshot();
      return;
    }
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    void this.openSocket();
  }

  refreshState(): void {
    if (!this.shouldStayConnected || !this.identity) {
      return;
    }
    if (this.isConnected()) {
      this.sendHeartbeat();
    } else {
      this.reconnectNow();
    }
    void this.fetchStateSnapshot();
  }

  sendCommand(
    action: ConnectCommandAction,
    payload: Record<string, unknown> = {},
    targetDeviceId?: string | null
  ): boolean {
    if (!this.identity) {
      return false;
    }
    const msg: ConnectCommandMessage = {
      fromDeviceId: this.identity.deviceId,
      targetDeviceId: targetDeviceId ?? undefined,
      action,
      payload,
      timestamp: Date.now(),
    };
    return this.sendStompJson('/app/connect/command', msg);
  }

  transferPlayback(
    targetDeviceId: string,
    snapshot?: ConnectStateUpdatePayload | null
  ): boolean {
    const payload: Record<string, unknown> = { targetDeviceId };
    if (snapshot) {
      if (snapshot.queue) payload.queue = snapshot.queue;
      if (typeof snapshot.currentIndex === 'number') payload.currentIndex = snapshot.currentIndex;
      if (snapshot.currentTrackId !== undefined) payload.currentTrackId = snapshot.currentTrackId;
      if (snapshot.currentTrack !== undefined) payload.currentTrack = snapshot.currentTrack;
      payload.positionMs = Math.max(0, Math.round(snapshot.positionMs));
      payload.durationMs = Math.max(0, Math.round(snapshot.durationMs));
      payload.isPlaying = snapshot.isPlaying;
      payload.volume = snapshot.volume;
      if (snapshot.repeatMode) payload.repeatMode = snapshot.repeatMode;
      if (typeof snapshot.shuffle === 'boolean') payload.shuffle = snapshot.shuffle;
      if (typeof snapshot.autoplayEnabled === 'boolean') {
        payload.autoplayEnabled = snapshot.autoplayEnabled;
      }
    }
    return this.sendCommand('TRANSFER_PLAYBACK', payload, targetDeviceId);
  }

  publishState(state: ConnectStateUpdatePayload): boolean {
    if (!this.identity) {
      return false;
    }
    return this.sendStompJson('/app/connect/state', {
      deviceId: this.identity.deviceId,
      queue: state.queue,
      currentIndex: state.currentIndex,
      currentTrackId: state.currentTrackId ?? state.currentTrack?.id ?? null,
      currentTrack: state.currentTrack,
      positionMs: Math.max(0, Math.round(state.positionMs)),
      durationMs: Math.max(0, Math.round(state.durationMs)),
      isPlaying: state.isPlaying,
      volume: Math.max(0, Math.min(1, state.volume)),
      repeatMode: state.repeatMode ?? 'OFF',
      shuffle: Boolean(state.shuffle),
      autoplayEnabled: state.autoplayEnabled ?? true,
      updatedAt: Date.now(),
    });
  }

  sendHeartbeat(): void {
    if (!this.isConnected() || !this.identity || !this.socket) {
      return;
    }
    try {
      if (isReactNativeRuntime()) {
        this.socket.send(new Uint8Array([0x0a]));
      } else {
        this.socket.send('\n');
      }
      this.sendStompJson('/app/connect/heartbeat', {
        deviceId: this.identity.deviceId,
      });
    } catch {
      // Socket close handler will trigger reconnect
    }
  }

  private async openSocket(): Promise<void> {
    if (!this.shouldStayConnected || !this.identity) {
      return;
    }

    const myGen = ++this.openGeneration;
    this.teardownSocket(false);
    this.clearPostConnectTimers();
    this.setStatus('connecting');

    // Proactively fetch REST `/api/v1/connect/state`:
    // 1. Hydrates current session & online devices immediately on startup.
    // 2. Automatically triggers SonusApiClient single-flight JWT refresh if access token expired.
    await this.fetchStateSnapshot();
    if (!this.shouldStayConnected || myGen !== this.openGeneration) {
      return;
    }

    const tokens = await this.apiClient.getStoredTokens();
    if (!this.shouldStayConnected || myGen !== this.openGeneration) {
      return;
    }
    if (!tokens?.accessToken) {
      this.setStatus('disconnected');
      this.scheduleReconnect();
      return;
    }

    const wsUrl = this.apiClient.getConnectWebSocketUrl();
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
      try {
        ws.binaryType = 'arraybuffer';
      } catch {
        // Ignore if runtime forbids setting binaryType
      }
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
      try {
        sendWebSocketFrame(ws, 'CONNECT', {
          'accept-version': '1.2',
          host: '/',
          'heart-beat': `${HEARTBEAT_INTERVAL_MS},${HEARTBEAT_INTERVAL_MS}`,
          Authorization: `Bearer ${tokens.accessToken}`,
        });
      } catch {
        this.teardownSocket(false);
        this.scheduleReconnect();
      }
    };

    ws.onmessage = (event) => {
      if (this.socket !== ws) {
        return;
      }
      let rawText: string | null = null;
      if (typeof event.data === 'string') {
        rawText = event.data;
      } else if (event.data instanceof ArrayBuffer) {
        rawText = utf8Decode(new Uint8Array(event.data));
      } else if (ArrayBuffer.isView(event.data)) {
        rawText = utf8Decode(
          new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength)
        );
      }
      if (!rawText) {
        return;
      }
      const frames = parseStompFrames(rawText);
      for (const frame of frames) {
        this.handleStompFrame(frame);
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect with backoff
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
        this.startHeartbeatTimer();
        // Wait briefly so Spring's clientInboundChannel registers SUBSCRIBE before
        // /app/connect/register triggers broadcastDevices() & broadcastState().
        this.clearPostConnectTimers();
        this.postConnectTimers.push(
          setTimeout(() => {
            if (this.isConnected()) {
              this.registerSelf();
            }
          }, 150)
        );
        break;
      }
      case 'MESSAGE': {
        const destination = frame.headers['destination'] ?? '';
        const subscription = frame.headers['subscription'] ?? '';
        const cleanBody = frame.body.replace(/\0+$/g, '').trim();
        if (!cleanBody) {
          return;
        }
        try {
          const parsed = JSON.parse(cleanBody) as unknown;
          if (
            subscription === this.subIds.devices ||
            destination.includes('/queue/connect/devices')
          ) {
            this.callbacks.onDevicesMessage?.(parsed as ConnectDevicesMessage);
          } else if (
            subscription === this.subIds.commands ||
            destination.includes('/queue/connect/commands')
          ) {
            this.callbacks.onCommand?.(parsed as ConnectCommandMessage);
          } else if (
            subscription === this.subIds.state ||
            destination.includes('/queue/connect/state')
          ) {
            this.callbacks.onSessionState?.(parsed as ConnectSessionState);
          } else if (
            subscription === this.subIds.imports ||
            destination.includes('/queue/imports')
          ) {
            this.callbacks.onImportUpdate?.(parsed as ImportJobResponse);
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
    this.sendSubscribe(this.subIds.devices, '/user/queue/connect/devices');
    this.sendSubscribe(this.subIds.commands, '/user/queue/connect/commands');
    this.sendSubscribe(this.subIds.state, '/user/queue/connect/state');
    this.sendSubscribe(this.subIds.imports, '/user/queue/imports');
  }

  private sendSubscribe(id: string, destination: string): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    sendWebSocketFrame(this.socket, 'SUBSCRIBE', {
      id,
      destination,
    });
  }

  private async fetchStateSnapshot(): Promise<void> {
    try {
      const response = await this.apiClient.getConnectState();
      if (response) {
        this.callbacks.onInitialState?.(response);
      }
    } catch {
      // Non-fatal while offline or server restarting
    }
  }

  private registerSelf(): void {
    if (!this.identity) {
      return;
    }
    this.sendStompJson('/app/connect/register', {
      deviceId: this.identity.deviceId,
      name: this.identity.name,
      type: this.identity.type,
      platform: this.identity.platform,
    });
  }

  private sendStompJson(destination: string, payload: unknown): boolean {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      const body = JSON.stringify(payload);
      sendWebSocketFrame(
        this.socket,
        'SEND',
        {
          destination,
          'content-type': 'application/json',
        },
        body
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

  private clearPostConnectTimers(): void {
    for (const t of this.postConnectTimers) {
      clearTimeout(t);
    }
    this.postConnectTimers = [];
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
        sendWebSocketFrame(ws, 'DISCONNECT');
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
