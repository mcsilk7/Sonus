import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import { Bonjour, type Service } from 'bonjour-service';
import { WebSocket, WebSocketServer } from 'ws';

export const DEFAULT_CONNECT_PORT = 47890;
export const CONNECT_PROTOCOL_VERSION = '1.2.0';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12h short-lived local Wi-Fi session token

export type ConnectPlatform = 'android' | 'ios' | 'desktop' | 'web';

export interface PendingPairRequest {
  requestId: string;
  deviceId: string;
  deviceName: string;
  platform: ConnectPlatform;
  remoteAddress?: string;
  requestedAt: number;
}

export interface ConnectedControllerInfo {
  deviceId: string;
  deviceName: string;
  platform: ConnectPlatform;
  connectedAt: number;
}

export interface ConnectReceiverStatus {
  discoverable: boolean;
  running: boolean;
  deviceName: string;
  host: string;
  addresses: string[];
  port: number;
  connectedController: ConnectedControllerInfo | null;
  pendingRequest: PendingPairRequest | null;
}

export interface RemotePlaybackState {
  isPlaying: boolean;
  currentTrack: unknown | null;
  positionMs: number;
  durationMs: number;
  volume: number;
  queue: unknown[];
  currentIndex?: number;
  repeatMode?: 'OFF' | 'ALL' | 'ONE';
  shuffle?: boolean;
  autoplayEnabled?: boolean;
  nearbyTvs?: unknown[];
  activeCastDevice?: unknown | null;
  updatedAt?: number;
}

export interface IncomingConnectCommand {
  action:
    | 'PLAY_TRACK'
    | 'PAUSE'
    | 'RESUME'
    | 'SEEK'
    | 'NEXT'
    | 'PREV'
    | 'SET_VOLUME'
    | 'SYNC_QUEUE'
    | 'CAST_TO_TV'
    | 'STOP_CAST'
    | 'REFRESH_DEVICES';
  payload?: Record<string, unknown>;
}

interface PendingSocketEntry {
  request: PendingPairRequest;
  socket: WebSocket;
}

interface ActiveSession {
  token: string;
  expiresAt: number;
  socket: WebSocket;
  info: ConnectedControllerInfo;
}

export interface SonusConnectServerCallbacks {
  onStatusChanged: (status: ConnectReceiverStatus) => void;
  onPairRequest: (request: PendingPairRequest) => void;
  onCommand: (command: IncomingConnectCommand) => void;
  onControllerStateUpdate?: (payload: {
    activeOnController: boolean;
    state: RemotePlaybackState;
  }) => void;
}

const VALID_PLATFORMS = new Set<string>(['android', 'ios', 'desktop', 'web']);
const VALID_ACTIONS = new Set<string>([
  'PLAY_TRACK',
  'PAUSE',
  'RESUME',
  'SEEK',
  'NEXT',
  'PREV',
  'SET_VOLUME',
  'SYNC_QUEUE',
  'CAST_TO_TV',
  'STOP_CAST',
  'REFRESH_DEVICES',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getLocalLanAddresses(): string[] {
  const interfaces = os.networkInterfaces();
  const preferred: string[] = [];
  const secondary: string[] = [];

  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries) {
      continue;
    }
    const lowerName = ifaceName.toLowerCase();
    const isVirtualBridge =
      lowerName.startsWith('docker') ||
      lowerName.startsWith('br-') ||
      lowerName.startsWith('veth') ||
      lowerName.startsWith('virbr') ||
      lowerName.startsWith('cni');

    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) {
        continue;
      }
      if (isVirtualBridge) {
        secondary.push(entry.address);
      } else {
        preferred.push(entry.address);
      }
    }
  }

  if (preferred.length > 0) {
    return preferred;
  }
  if (secondary.length > 0) {
    return secondary;
  }
  return ['127.0.0.1'];
}

function tokensEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Electron Main Process Sonus Connect receiver:
 * - Local WebSocket server (`ws`) listening on LAN (default port 47890)
 * - mDNS / Zeroconf publisher (`bonjour-service`) advertising `_sonus._tcp`
 * - Explicit user-approved pairing handshake with short-lived sessionToken
 */
export class SonusConnectServer {
  private readonly callbacks: SonusConnectServerCallbacks;
  private readonly desiredPort: number;
  private readonly deviceName: string;

  private wss: WebSocketServer | null = null;
  private bonjour: Bonjour | null = null;
  private mdnsService: Service | null = null;
  private actualPort = DEFAULT_CONNECT_PORT;
  private discoverable = true;

  private pendingRequests = new Map<string, PendingSocketEntry>();
  private accountUserId: string | null = null;
  private activeSession: ActiveSession | null = null;
  private latestState: RemotePlaybackState = {
    isPlaying: false,
    currentTrack: null,
    positionMs: 0,
    durationMs: 0,
    volume: 0.85,
    queue: [],
    currentIndex: -1,
    repeatMode: 'OFF',
    shuffle: false,
    autoplayEnabled: true,
    updatedAt: Date.now(),
  };

  constructor(callbacks: SonusConnectServerCallbacks) {
    this.callbacks = callbacks;
    const envPort = Number(process.env.SONUS_CONNECT_PORT);
    this.desiredPort =
      Number.isInteger(envPort) && envPort > 0 && envPort <= 65535
        ? envPort
        : DEFAULT_CONNECT_PORT;
    const hostLabel = os.hostname().trim();
    this.deviceName =
      process.env.SONUS_DEVICE_NAME?.trim() ||
      (hostLabel ? `Sonus (${hostLabel})` : 'Sonus Desktop');
  }

  async start(): Promise<ConnectReceiverStatus> {
    this.discoverable = true;
    if (!this.wss) {
      await this.startWebSocketServer(this.desiredPort);
    }
    this.publishMdns();
    const status = this.getStatus();
    this.callbacks.onStatusChanged(status);
    return status;
  }

  async stop(): Promise<ConnectReceiverStatus> {
    this.discoverable = false;
    this.rejectAllPending('Wykrywanie Sonus Connect zostało wyłączone na komputerze.');
    this.disconnectController('Wykrywanie Sonus Connect zostało wyłączone na komputerze.');
    this.unpublishMdns();

    if (this.wss) {
      const server = this.wss;
      this.wss = null;
      await new Promise<void>((resolve) => {
        try {
          for (const client of server.clients) {
            client.terminate();
          }
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }

    const status = this.getStatus();
    this.callbacks.onStatusChanged(status);
    return status;
  }

  async setDiscoverable(enabled: boolean): Promise<ConnectReceiverStatus> {
    if (enabled) {
      return this.start();
    }
    return this.stop();
  }

  setAccount(userId: string | null): ConnectReceiverStatus {
    const normalized = userId?.trim() || null;
    if (this.accountUserId !== normalized) {
      this.accountUserId = normalized;
      if (this.discoverable && this.wss) {
        this.publishMdns();
      }
    }
    const status = this.getStatus();
    this.callbacks.onStatusChanged(status);
    return status;
  }

  getStatus(): ConnectReceiverStatus {
    const addresses = getLocalLanAddresses();
    const firstPending = this.pendingRequests.values().next().value as
      | PendingSocketEntry
      | undefined;

    return {
      discoverable: this.discoverable,
      running: this.wss !== null,
      deviceName: this.deviceName,
      host: addresses[0] ?? '127.0.0.1',
      addresses,
      port: this.actualPort,
      connectedController: this.activeSession ? { ...this.activeSession.info } : null,
      pendingRequest: firstPending ? { ...firstPending.request } : null,
    };
  }

  respondToPairRequest(requestId: string, allow: boolean): ConnectReceiverStatus {
    const entry = this.pendingRequests.get(requestId);
    if (!entry) {
      return this.getStatus();
    }
    this.pendingRequests.delete(requestId);

    const { request, socket } = entry;
    if (socket.readyState !== WebSocket.OPEN) {
      const status = this.getStatus();
      this.callbacks.onStatusChanged(status);
      return status;
    }

    if (!allow) {
      this.sendJson(socket, {
        type: 'PAIR_REJECTED',
        reason: 'Użytkownik odrzucił prośbę o parowanie na komputerze.',
      });
      socket.close(4003, 'Pairing rejected');
      const status = this.getStatus();
      this.callbacks.onStatusChanged(status);
      return status;
    }

    // Replace any previous active controller cleanly
    if (this.activeSession && this.activeSession.socket !== socket) {
      this.disconnectController('Inne urządzenie przejęło sterowanie w Sonus Connect.');
    }

    const sessionToken = crypto.randomBytes(32).toString('hex');
    const info: ConnectedControllerInfo = {
      deviceId: request.deviceId,
      deviceName: request.deviceName,
      platform: request.platform,
      connectedAt: Date.now(),
    };

    this.activeSession = {
      token: sessionToken,
      expiresAt: Date.now() + SESSION_TTL_MS,
      socket,
      info,
    };

    this.sendJson(socket, {
      type: 'PAIR_APPROVED',
      sessionToken,
      receiverName: this.deviceName,
      currentState: this.latestState,
    });

    const status = this.getStatus();
    this.callbacks.onStatusChanged(status);
    return status;
  }

  disconnectController(reason = 'Rozłączono na komputerze.'): ConnectReceiverStatus {
    const session = this.activeSession;
    this.activeSession = null;

    if (session) {
      if (session.socket.readyState === WebSocket.OPEN) {
        this.sendJson(session.socket, {
          type: 'DISCONNECT',
          sessionToken: session.token,
          reason,
        });
        session.socket.close(1000, 'Disconnected by receiver');
      }
    }

    const status = this.getStatus();
    this.callbacks.onStatusChanged(status);
    return status;
  }

  broadcastStateUpdate(state: RemotePlaybackState): void {
    this.latestState = {
      ...state,
      updatedAt: Date.now(),
    };

    const session = this.activeSession;
    if (!session) {
      return;
    }

    if (Date.now() > session.expiresAt) {
      this.disconnectController('Sesja Sonus Connect wygasła. Połącz się ponownie.');
      return;
    }

    if (session.socket.readyState === WebSocket.OPEN) {
      this.sendJson(session.socket, {
        type: 'STATE_UPDATE',
        ...this.latestState,
      });
    }
  }

  handoffToController(payload: {
    track: unknown;
    queue: unknown[];
    currentIndex: number;
    positionMs: number;
    autoPlay: boolean;
  }): boolean {
    if (!this.activeSession || this.activeSession.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.sendJson(this.activeSession.socket, {
      type: 'HANDOFF_TO_CONTROLLER',
      ...payload,
    });
    return true;
  }

  reclaimToDesktop(): boolean {
    if (!this.activeSession || this.activeSession.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.sendJson(this.activeSession.socket, {
      type: 'RECLAIM_TO_DESKTOP',
    });
    return true;
  }

  sendControllerCommand(
    action: IncomingConnectCommand['action'],
    payload?: Record<string, unknown>
  ): boolean {
    if (!this.activeSession || this.activeSession.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.sendJson(this.activeSession.socket, {
      type: 'CONTROLLER_COMMAND',
      action,
      ...(payload !== undefined ? { payload } : {}),
    });
    return true;
  }

  private async startWebSocketServer(port: number): Promise<void> {
    const attemptBind = (targetPort: number): Promise<WebSocketServer> =>
      new Promise((resolve, reject) => {
        const server = new WebSocketServer({ host: '0.0.0.0', port: targetPort });
        const onError = (err: NodeJS.ErrnoException) => {
          server.removeListener('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.removeListener('error', onError);
          resolve(server);
        };
        server.once('error', onError);
        server.once('listening', onListening);
      });

    let server: WebSocketServer;
    try {
      server = await attemptBind(port);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EADDRINUSE' && port !== 0) {
        // Fallback to any ephemeral port if 47890 is already taken
        server = await attemptBind(0);
      } else {
        throw err;
      }
    }

    const addr = server.address();
    this.actualPort =
      typeof addr === 'object' && addr !== null ? addr.port : port;
    this.wss = server;

    server.on('connection', (socket, req) => {
      this.handleSocketConnection(socket, req);
    });
  }

  private handleSocketConnection(socket: WebSocket, req: IncomingMessage): void {
    const rawAddr = req.socket.remoteAddress ?? '';
    const remoteAddress = rawAddr.startsWith('::ffff:') ? rawAddr.slice(7) : rawAddr;

    socket.on('message', (data) => {
      const text = typeof data === 'string' ? data : data.toString('utf8');
      this.handleRawMessage(socket, text, remoteAddress);
    });

    socket.on('close', () => {
      let changed = false;
      for (const [reqId, entry] of this.pendingRequests.entries()) {
        if (entry.socket === socket) {
          this.pendingRequests.delete(reqId);
          changed = true;
        }
      }
      if (this.activeSession?.socket === socket) {
        this.activeSession = null;
        changed = true;
      }
      if (changed) {
        this.callbacks.onStatusChanged(this.getStatus());
      }
    });

    socket.on('error', () => {
      // Close event handles cleanup safely without crashing Main Process
    });
  }

  private handleRawMessage(
    socket: WebSocket,
    raw: string,
    remoteAddress: string
  ): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }

    if (!isRecord(parsed) || typeof parsed.type !== 'string') {
      return;
    }

    if (parsed.type === 'PAIR_REQUEST') {
      const deviceId =
        typeof parsed.deviceId === 'string' && parsed.deviceId.trim()
          ? parsed.deviceId.trim()
          : null;
      const deviceName =
        typeof parsed.deviceName === 'string' && parsed.deviceName.trim()
          ? parsed.deviceName.trim()
          : null;
      const platform =
        typeof parsed.platform === 'string' && VALID_PLATFORMS.has(parsed.platform)
          ? (parsed.platform as ConnectPlatform)
          : null;
      const incomingUserId =
        typeof parsed.userId === 'string' && parsed.userId.trim()
          ? parsed.userId.trim()
          : null;

      if (!deviceId || !deviceName || !platform) {
        this.sendJson(socket, {
          type: 'PAIR_REJECTED',
          reason: 'Nieprawidłowe dane żądania parowania.',
        });
        socket.close(4000, 'Invalid PAIR_REQUEST');
        return;
      }

      // Spotify-like same-account security: auto-connect only when logged into the same Sonus account
      if (this.accountUserId && incomingUserId && this.accountUserId !== incomingUserId) {
        this.sendJson(socket, {
          type: 'PAIR_REJECTED',
          reason: 'Urządzenie jest zalogowane na inne konto Sonus.',
        });
        socket.close(4003, 'Account mismatch');
        return;
      }

      const request: PendingPairRequest = {
        requestId: crypto.randomUUID(),
        deviceId,
        deviceName,
        platform,
        remoteAddress: remoteAddress || undefined,
        requestedAt: Date.now(),
      };

      this.pendingRequests.set(request.requestId, { request, socket });

      // Automatic same-account Wi-Fi connection (no approval popup)
      this.respondToPairRequest(request.requestId, true);
      return;
    }

    if (parsed.type === 'COMMAND') {
      const sessionToken =
        typeof parsed.sessionToken === 'string' ? parsed.sessionToken : '';
      const session = this.activeSession;

      if (
        !session ||
        session.socket !== socket ||
        Date.now() > session.expiresAt ||
        !sessionToken ||
        !tokensEqual(sessionToken, session.token)
      ) {
        this.sendJson(socket, {
          type: 'PAIR_REJECTED',
          reason: 'Nieautoryzowana komenda (brak ważnego tokenu sesji).',
        });
        socket.close(4001, 'Unauthorized');
        return;
      }

      const action =
        typeof parsed.action === 'string' && VALID_ACTIONS.has(parsed.action)
          ? (parsed.action as IncomingConnectCommand['action'])
          : null;
      if (!action) {
        return;
      }

      const payload = isRecord(parsed.payload) ? parsed.payload : undefined;
      this.callbacks.onCommand({ action, payload });
      return;
    }

    if (parsed.type === 'CONTROLLER_STATE_UPDATE') {
      const sessionToken =
        typeof parsed.sessionToken === 'string' ? parsed.sessionToken : '';
      const session = this.activeSession;
      if (
        !session ||
        session.socket !== socket ||
        Date.now() > session.expiresAt ||
        !sessionToken ||
        !tokensEqual(sessionToken, session.token)
      ) {
        return;
      }
      const state: RemotePlaybackState = {
        isPlaying: Boolean(parsed.isPlaying),
        currentTrack: parsed.currentTrack ?? null,
        positionMs: typeof parsed.positionMs === 'number' ? parsed.positionMs : 0,
        durationMs: typeof parsed.durationMs === 'number' ? parsed.durationMs : 0,
        volume: typeof parsed.volume === 'number' ? parsed.volume : 1,
        queue: Array.isArray(parsed.queue) ? parsed.queue : [],
        currentIndex: typeof parsed.currentIndex === 'number' ? parsed.currentIndex : undefined,
        repeatMode:
          parsed.repeatMode === 'OFF' ||
          parsed.repeatMode === 'ALL' ||
          parsed.repeatMode === 'ONE'
            ? parsed.repeatMode
            : undefined,
        shuffle: typeof parsed.shuffle === 'boolean' ? parsed.shuffle : undefined,
        autoplayEnabled:
          typeof parsed.autoplayEnabled === 'boolean' ? parsed.autoplayEnabled : undefined,
        updatedAt: Date.now(),
      };
      this.callbacks.onControllerStateUpdate?.({
        activeOnController: Boolean(parsed.activeOnController),
        state,
      });
      return;
    }

    if (parsed.type === 'DISCONNECT') {
      const sessionToken =
        typeof parsed.sessionToken === 'string' ? parsed.sessionToken : '';
      if (
        this.activeSession &&
        this.activeSession.socket === socket &&
        tokensEqual(sessionToken, this.activeSession.token)
      ) {
        this.activeSession = null;
        socket.close(1000, 'Client disconnected');
        this.callbacks.onStatusChanged(this.getStatus());
      }
    }
  }

  private rejectAllPending(reason: string): void {
    for (const entry of this.pendingRequests.values()) {
      if (entry.socket.readyState === WebSocket.OPEN) {
        this.sendJson(entry.socket, { type: 'PAIR_REJECTED', reason });
        entry.socket.close(4003, 'Receiver stopped');
      }
    }
    this.pendingRequests.clear();
  }

  private publishMdns(): void {
    this.unpublishMdns();
    try {
      const lanHost = getLocalLanAddresses()[0];
      const bonjourOpts = (
        lanHost && lanHost !== '127.0.0.1' ? { interface: lanHost } : {}
      ) as ConstructorParameters<typeof Bonjour>[0];
      this.bonjour = new Bonjour(bonjourOpts);
      const txt: Record<string, string> = {
        deviceName: this.deviceName,
        version: CONNECT_PROTOCOL_VERSION,
        port: String(this.actualPort),
      };
      if (this.accountUserId) {
        txt.userId = this.accountUserId;
      }
      this.mdnsService = this.bonjour.publish({
        name: this.deviceName,
        type: 'sonus',
        protocol: 'tcp',
        port: this.actualPort,
        txt,
      });
      this.mdnsService.on('error', () => {
        // Non-fatal if OS mDNS interface fluctuates
      });
    } catch {
      this.mdnsService = null;
    }
  }

  private unpublishMdns(): void {
    try {
      this.mdnsService?.stop?.();
    } catch {
      // Ignore mDNS teardown errors
    }
    this.mdnsService = null;
    try {
      this.bonjour?.unpublishAll?.();
      this.bonjour?.destroy();
    } catch {
      // Ignore mDNS teardown errors
    }
    this.bonjour = null;
  }

  private sendJson(socket: WebSocket, payload: Record<string, unknown>): void {
    if (socket.readyState !== WebSocket.OPEN) {
      return;
    }
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      // Ignore write error on closing socket
    }
  }
}
