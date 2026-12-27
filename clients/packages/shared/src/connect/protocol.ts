import type { RepeatMode, Track } from '../types';

export const SONUS_CONNECT_SERVICE_TYPE = 'sonus';
export const SONUS_CONNECT_MDNS_TYPE = '_sonus._tcp';
export const SONUS_CONNECT_DEFAULT_PORT = 47890;
export const SONUS_CONNECT_PROTOCOL_VERSION = '1.2.0';
export const SONUS_CONNECT_PAIR_TIMEOUT_MS = 30_000;

export type ConnectPlatform = 'android' | 'ios' | 'desktop' | 'web';

export type DeviceKind = 'sonus' | 'chromecast' | 'dlna';

export type ConnectMode = 'local' | 'remote';

export type ConnectConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'awaiting_approval'
  | 'connected'
  | 'rejected'
  | 'disconnected'
  | 'error';

export interface DiscoveredDevice {
  id: string;
  name: string;
  host: string;
  port: number;
  kind?: DeviceKind;
  userId?: string;
  model?: string;
  version?: string;
  controlUrl?: string;
  renderingControlUrl?: string;
  source: 'mdns' | 'ssdp' | 'manual';
  lastSeenAt: number;
}

export interface CastMediaPayload {
  url: string;
  title: string;
  artist: string;
  album?: string | null;
  coverUrl?: string | null;
  mimeType?: string | null;
  durationMs?: number;
  positionMs?: number;
}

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
  nearbyDevices?: DiscoveredDevice[];
  activeCastDevice?: DiscoveredDevice | null;
}

export interface RemotePlaybackState {
  isPlaying: boolean;
  currentTrack: Track | null;
  positionMs: number;
  durationMs: number;
  volume: number;
  queue: Track[];
  currentIndex?: number;
  repeatMode?: RepeatMode;
  shuffle?: boolean;
  autoplayEnabled?: boolean;
  nearbyTvs?: DiscoveredDevice[];
  activeCastDevice?: DiscoveredDevice | null;
  updatedAt?: number;
}

export type ConnectCommandAction =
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

export interface PlayTrackCommandPayload {
  sonusId: string;
  positionMs?: number;
  track?: Track;
}

export interface SeekCommandPayload {
  positionMs: number;
}

export interface SetVolumeCommandPayload {
  volume: number;
}

export interface SyncQueueCommandPayload {
  queue: Track[];
  currentIndex?: number;
  autoPlay?: boolean;
  positionMs?: number;
}

export interface CastToTvCommandPayload {
  deviceId: string;
}

export interface ConnectCommandPayloadMap {
  PLAY_TRACK: PlayTrackCommandPayload;
  PAUSE: Record<string, never> | undefined;
  RESUME: Record<string, never> | undefined;
  SEEK: SeekCommandPayload;
  NEXT: Record<string, never> | undefined;
  PREV: Record<string, never> | undefined;
  SET_VOLUME: SetVolumeCommandPayload;
  SYNC_QUEUE: SyncQueueCommandPayload;
  CAST_TO_TV: CastToTvCommandPayload;
  STOP_CAST: Record<string, never> | undefined;
  REFRESH_DEVICES: Record<string, never> | undefined;
}

export type ConnectCommandMessage<A extends ConnectCommandAction = ConnectCommandAction> = {
  [K in A]: {
    type: 'COMMAND';
    sessionToken: string;
    action: K;
    payload?: ConnectCommandPayloadMap[K];
  };
}[A];

export interface PairRequestMessage {
  type: 'PAIR_REQUEST';
  deviceId: string;
  deviceName: string;
  platform: ConnectPlatform;
  userId?: string;
}

export interface PairApprovedMessage {
  type: 'PAIR_APPROVED';
  sessionToken: string;
  receiverName: string;
  currentState: RemotePlaybackState;
}

export interface PairRejectedMessage {
  type: 'PAIR_REJECTED';
  reason: string;
}

export interface StateUpdateMessage extends RemotePlaybackState {
  type: 'STATE_UPDATE';
}

export interface DisconnectMessage {
  type: 'DISCONNECT';
  sessionToken: string;
  reason?: string;
}

export interface HandoffToControllerMessage {
  type: 'HANDOFF_TO_CONTROLLER';
  track: Track | null;
  queue: Track[];
  currentIndex: number;
  positionMs: number;
  autoPlay: boolean;
}

export interface ReclaimToDesktopMessage {
  type: 'RECLAIM_TO_DESKTOP';
}

export interface ControllerCommandMessage {
  type: 'CONTROLLER_COMMAND';
  action: ConnectCommandAction;
  payload?: Record<string, unknown>;
}

export interface ControllerStateUpdateMessage extends RemotePlaybackState {
  type: 'CONTROLLER_STATE_UPDATE';
  sessionToken: string;
  activeOnController: boolean;
}

export type ConnectMessage =
  | PairRequestMessage
  | PairApprovedMessage
  | PairRejectedMessage
  | ConnectCommandMessage
  | StateUpdateMessage
  | DisconnectMessage
  | HandoffToControllerMessage
  | ReclaimToDesktopMessage
  | ControllerCommandMessage
  | ControllerStateUpdateMessage;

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

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asFiniteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function sanitizeRemoteState(raw: unknown): RemotePlaybackState | null {
  if (!isRecord(raw)) {
    return null;
  }
  const queue = Array.isArray(raw.queue) ? (raw.queue as Track[]) : [];
  const currentTrack =
    raw.currentTrack === null || raw.currentTrack === undefined
      ? null
      : isRecord(raw.currentTrack)
        ? (raw.currentTrack as unknown as Track)
        : null;

  return {
    isPlaying: Boolean(raw.isPlaying),
    currentTrack,
    positionMs: Math.max(0, asFiniteNumber(raw.positionMs, 0)),
    durationMs: Math.max(0, asFiniteNumber(raw.durationMs, 0)),
    volume: Math.min(1, Math.max(0, asFiniteNumber(raw.volume, 0.85))),
    queue,
    currentIndex:
      typeof raw.currentIndex === 'number' && Number.isFinite(raw.currentIndex)
        ? raw.currentIndex
        : undefined,
    repeatMode:
      raw.repeatMode === 'OFF' || raw.repeatMode === 'ALL' || raw.repeatMode === 'ONE'
        ? raw.repeatMode
        : undefined,
    shuffle: typeof raw.shuffle === 'boolean' ? raw.shuffle : undefined,
    autoplayEnabled:
      typeof raw.autoplayEnabled === 'boolean' ? raw.autoplayEnabled : undefined,
    nearbyTvs: Array.isArray(raw.nearbyTvs)
      ? (raw.nearbyTvs as DiscoveredDevice[])
      : undefined,
    activeCastDevice:
      raw.activeCastDevice === null
        ? null
        : isRecord(raw.activeCastDevice)
          ? (raw.activeCastDevice as unknown as DiscoveredDevice)
          : undefined,
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
        ? raw.updatedAt
        : undefined,
  };
}

export function serializeConnectMessage(message: ConnectMessage): string {
  return JSON.stringify(message);
}

export function parseConnectMessage(raw: string): ConnectMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || typeof parsed.type !== 'string') {
    return null;
  }

  switch (parsed.type) {
    case 'PAIR_REQUEST': {
      const deviceId = asNonEmptyString(parsed.deviceId);
      const deviceName = asNonEmptyString(parsed.deviceName);
      const platform =
        typeof parsed.platform === 'string' && VALID_PLATFORMS.has(parsed.platform)
          ? (parsed.platform as ConnectPlatform)
          : null;
      if (!deviceId || !deviceName || !platform) {
        return null;
      }
      return {
        type: 'PAIR_REQUEST',
        deviceId,
        deviceName,
        platform,
        userId: asNonEmptyString(parsed.userId) ?? undefined,
      };
    }

    case 'PAIR_APPROVED': {
      const sessionToken = asNonEmptyString(parsed.sessionToken);
      const receiverName = asNonEmptyString(parsed.receiverName);
      const currentState = sanitizeRemoteState(parsed.currentState);
      if (!sessionToken || !receiverName || !currentState) {
        return null;
      }
      return {
        type: 'PAIR_APPROVED',
        sessionToken,
        receiverName,
        currentState,
      };
    }

    case 'PAIR_REJECTED': {
      const reason = asNonEmptyString(parsed.reason) ?? 'Odrzucono prośbę o parowanie';
      return {
        type: 'PAIR_REJECTED',
        reason,
      };
    }

    case 'COMMAND': {
      const sessionToken = asNonEmptyString(parsed.sessionToken);
      const action =
        typeof parsed.action === 'string' && VALID_ACTIONS.has(parsed.action)
          ? (parsed.action as ConnectCommandAction)
          : null;
      if (!sessionToken || !action) {
        return null;
      }

      const rawPayload = isRecord(parsed.payload) ? parsed.payload : undefined;

      if (action === 'PLAY_TRACK') {
        const sonusId =
          asNonEmptyString(rawPayload?.sonusId) ?? asNonEmptyString(rawPayload?.sonus_id);
        if (!sonusId) {
          return null;
        }
        return {
          type: 'COMMAND',
          sessionToken,
          action: 'PLAY_TRACK',
          payload: {
            sonusId,
            positionMs:
              rawPayload?.positionMs !== undefined
                ? Math.max(0, asFiniteNumber(rawPayload.positionMs, 0))
                : undefined,
            track: isRecord(rawPayload?.track)
              ? (rawPayload.track as unknown as Track)
              : undefined,
          },
        };
      }

      if (action === 'SEEK') {
        if (rawPayload?.positionMs === undefined) {
          return null;
        }
        return {
          type: 'COMMAND',
          sessionToken,
          action: 'SEEK',
          payload: {
            positionMs: Math.max(0, asFiniteNumber(rawPayload.positionMs, 0)),
          },
        };
      }

      if (action === 'SET_VOLUME') {
        if (rawPayload?.volume === undefined) {
          return null;
        }
        return {
          type: 'COMMAND',
          sessionToken,
          action: 'SET_VOLUME',
          payload: {
            volume: Math.min(1, Math.max(0, asFiniteNumber(rawPayload.volume, 0.85))),
          },
        };
      }

      if (action === 'SYNC_QUEUE') {
        if (!rawPayload || !Array.isArray(rawPayload.queue)) {
          return null;
        }
        return {
          type: 'COMMAND',
          sessionToken,
          action: 'SYNC_QUEUE',
          payload: {
            queue: rawPayload.queue as Track[],
            currentIndex:
              typeof rawPayload.currentIndex === 'number' && Number.isFinite(rawPayload.currentIndex)
                ? rawPayload.currentIndex
                : undefined,
            autoPlay:
              typeof rawPayload.autoPlay === 'boolean' ? rawPayload.autoPlay : undefined,
            positionMs:
              rawPayload.positionMs !== undefined
                ? Math.max(0, asFiniteNumber(rawPayload.positionMs, 0))
                : undefined,
          },
        };
      }

      if (action === 'CAST_TO_TV') {
        const deviceId = asNonEmptyString(rawPayload?.deviceId);
        if (!deviceId) {
          return null;
        }
        return {
          type: 'COMMAND',
          sessionToken,
          action: 'CAST_TO_TV',
          payload: { deviceId },
        };
      }

      return {
        type: 'COMMAND',
        sessionToken,
        action,
      } as ConnectCommandMessage;
    }

    case 'STATE_UPDATE': {
      const state = sanitizeRemoteState(parsed);
      if (!state) {
        return null;
      }
      return {
        type: 'STATE_UPDATE',
        ...state,
      };
    }

    case 'DISCONNECT': {
      const sessionToken = asNonEmptyString(parsed.sessionToken);
      if (!sessionToken) {
        return null;
      }
      return {
        type: 'DISCONNECT',
        sessionToken,
        reason: asNonEmptyString(parsed.reason) ?? undefined,
      };
    }

    case 'HANDOFF_TO_CONTROLLER': {
      const queue = Array.isArray(parsed.queue) ? (parsed.queue as Track[]) : [];
      const track =
        parsed.track === null || parsed.track === undefined
          ? null
          : isRecord(parsed.track)
            ? (parsed.track as unknown as Track)
            : null;
      return {
        type: 'HANDOFF_TO_CONTROLLER',
        track,
        queue,
        currentIndex: Math.max(0, Math.floor(asFiniteNumber(parsed.currentIndex, 0))),
        positionMs: Math.max(0, asFiniteNumber(parsed.positionMs, 0)),
        autoPlay: parsed.autoPlay !== false,
      };
    }

    case 'RECLAIM_TO_DESKTOP': {
      return { type: 'RECLAIM_TO_DESKTOP' };
    }

    case 'CONTROLLER_COMMAND': {
      const action =
        typeof parsed.action === 'string' && VALID_ACTIONS.has(parsed.action)
          ? (parsed.action as ConnectCommandAction)
          : null;
      if (!action) {
        return null;
      }
      return {
        type: 'CONTROLLER_COMMAND',
        action,
        payload: isRecord(parsed.payload) ? parsed.payload : undefined,
      };
    }

    case 'CONTROLLER_STATE_UPDATE': {
      const sessionToken = asNonEmptyString(parsed.sessionToken);
      const state = sanitizeRemoteState(parsed);
      if (!sessionToken || !state) {
        return null;
      }
      return {
        type: 'CONTROLLER_STATE_UPDATE',
        sessionToken,
        activeOnController: Boolean(parsed.activeOnController),
        ...state,
      };
    }

    default:
      return null;
  }
}

export function parseHostPort(
  input: string,
  defaultPort = SONUS_CONNECT_DEFAULT_PORT
): { host: string; port: number } | null {
  const trimmed = input.trim().replace(/^wss?:\/\//i, '').replace(/\/.*$/, '');
  if (!trimmed) {
    return null;
  }

  // Handle IPv6 [::1]:47890 or host:port or plain host
  let host = trimmed;
  let port = defaultPort;

  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx <= 1) {
      return null;
    }
    host = trimmed.slice(1, closeIdx);
    const rest = trimmed.slice(closeIdx + 1);
    if (rest.startsWith(':')) {
      const parsedPort = Number(rest.slice(1));
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        return null;
      }
      port = parsedPort;
    } else if (rest.length > 0) {
      return null;
    }
  } else {
    const colonIdx = trimmed.lastIndexOf(':');
    if (colonIdx > 0) {
      const hostPart = trimmed.slice(0, colonIdx).trim();
      const portPart = trimmed.slice(colonIdx + 1).trim();
      const parsedPort = Number(portPart);
      if (!hostPart || !Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        return null;
      }
      host = hostPart;
      port = parsedPort;
    }
  }

  if (!host || /\s/.test(host)) {
    return null;
  }

  return { host, port };
}

export function formatDeviceAddress(host: string, port: number): string {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
}
