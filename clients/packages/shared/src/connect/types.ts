import type { RepeatMode, Track } from '../types';

export type ConnectDeviceType = 'SONUS_DESKTOP' | 'SONUS_MOBILE' | 'CHROMECAST' | 'DLNA';

export type ConnectConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export type ConnectCommandAction =
  | 'PLAY_TRACK'
  | 'PAUSE'
  | 'RESUME'
  | 'SEEK'
  | 'NEXT'
  | 'PREV'
  | 'SET_VOLUME'
  | 'SYNC_QUEUE'
  | 'TRANSFER_PLAYBACK'
  | 'PAIR_REQUEST'
  | 'PAIR_APPROVED'
  | 'PAIR_REJECTED';

export interface ConnectDevice {
  deviceId: string;
  deviceName: string;
  type: ConnectDeviceType;
  platform: string;
  isOnline: boolean;
  isActive: boolean;
  isCurrentDevice?: boolean;
  trusted?: boolean;
  lastSeenAt: number;
  capabilities?: string[];
  // Local network discovery metadata (used for CHROMECAST / DLNA TVs)
  host?: string;
  port?: number;
  model?: string;
  location?: string;
}

export interface ConnectCommandMessage {
  fromDeviceId: string;
  targetDeviceId: string;
  action: ConnectCommandAction;
  payload?: Record<string, unknown>;
  timestamp?: number;
}

export interface PlaybackStateSnapshot {
  deviceId: string;
  isActive?: boolean;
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
  updatedAt?: number;
}

export interface SessionDevicesSnapshot {
  userId: string;
  activeDeviceId: string | null;
  devices: ConnectDevice[];
  trustedDeviceIds: string[];
  playbackState: PlaybackStateSnapshot | null;
  updatedAt: number;
}

export interface PendingPairRequest {
  fromDeviceId: string;
  fromDeviceName: string;
  platform: string;
  requestedAt: number;
}

export interface CastMediaPayload {
  trackId: string;
  castUrl: string;
  title: string;
  artist: string;
  album?: string | null;
  coverUrl?: string | null;
  mimeType: string;
  durationMs: number;
  positionMs?: number;
}

export interface LocalCastStatus {
  activeDevice: ConnectDevice | null;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  trackEnded?: boolean;
}
