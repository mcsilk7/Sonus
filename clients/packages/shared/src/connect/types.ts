import type { RepeatMode, Track } from '../types';

export type ConnectDeviceType = 'DESKTOP' | 'MOBILE' | 'TV';

export type ConnectConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export type ConnectCommandAction =
  | 'TRANSFER_PLAYBACK'
  | 'LOAD_STATE'
  | 'PAUSE_LOCAL'
  | 'PLAY'
  | 'PAUSE'
  | 'SEEK'
  | 'NEXT'
  | 'PREV'
  | 'SET_VOLUME'
  | 'SET_QUEUE';

export interface ConnectDevice {
  deviceId: string;
  name: string;
  type: ConnectDeviceType;
  platform: string;
  isActive: boolean;
  lastSeenAt: number;
  isCurrentDevice?: boolean;
}

export interface ConnectCommandMessage {
  fromDeviceId: string;
  targetDeviceId?: string | null;
  action: ConnectCommandAction;
  payload?: Record<string, unknown>;
  timestamp?: number;
}

export interface ConnectSessionState {
  userId?: string;
  activeDeviceId: string | null;
  queue: Track[];
  currentIndex: number;
  currentTrackId: string | null;
  currentTrack: Track | null;
  positionMs: number;
  durationMs: number;
  isPlaying: boolean;
  volume: number;
  repeatMode: RepeatMode;
  shuffle: boolean;
  autoplayEnabled: boolean;
  updatedAt: number;
}

export interface ConnectStateUpdatePayload {
  queue?: Track[];
  currentIndex?: number;
  currentTrackId?: string | null;
  currentTrack?: Track | null;
  positionMs: number;
  durationMs: number;
  isPlaying: boolean;
  volume: number;
  repeatMode?: RepeatMode;
  shuffle?: boolean;
  autoplayEnabled?: boolean;
}

export interface ConnectDevicesMessage {
  userId: string;
  activeDeviceId: string | null;
  devices: ConnectDevice[];
  updatedAt: number;
}

export interface ConnectStateResponse {
  session: ConnectSessionState;
  devices: ConnectDevice[];
  updatedAt: number;
}
