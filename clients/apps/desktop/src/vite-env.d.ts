/// <reference types="vite/client" />

import type {
  DownloadFileResult,
  DownloadProgressInfo,
  OfflineMetadataSnapshot,
  StorageUsageInfo,
} from '@sonus/shared';

export interface DesktopCastDeviceRaw {
  id: string;
  name: string;
  host: string;
  port: number;
  kind: 'chromecast' | 'dlna';
  model?: string;
  location?: string;
}

export interface DesktopCastPlaybackPayload {
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  playerState: 'IDLE' | 'PLAYING' | 'PAUSED' | 'BUFFERING';
  updatedAt: number;
}

export interface DesktopCastStatusPayload {
  hostname?: string;
  devices: DesktopCastDeviceRaw[];
  activeDevice: DesktopCastDeviceRaw | null;
  playback?: DesktopCastPlaybackPayload | null;
}

export interface DesktopCastMediaRequest {
  url: string;
  title: string;
  artist: string;
  album?: string | null;
  coverUrl?: string | null;
  mimeType?: string | null;
  durationMs?: number;
  positionMs?: number;
  authToken?: string | null;
}

export interface SonusDesktopCastBridge {
  getStatus: () => Promise<DesktopCastStatusPayload | null>;
  refreshDevices: () => Promise<DesktopCastStatusPayload | null>;
  play: (
    deviceId: string,
    media: DesktopCastMediaRequest
  ) => Promise<DesktopCastStatusPayload | null>;
  pause: () => Promise<DesktopCastStatusPayload | null>;
  resume: () => Promise<DesktopCastStatusPayload | null>;
  seek: (positionMs: number) => Promise<DesktopCastStatusPayload | null>;
  setVolume: (volume: number) => Promise<DesktopCastStatusPayload | null>;
  stop: () => Promise<DesktopCastStatusPayload | null>;
  onStatusChanged: (cb: (status: DesktopCastStatusPayload) => void) => () => void;
  onTrackEnded: (cb: () => void) => () => void;
}

export interface SonusDesktopOfflineBridge {
  downloadFile: (params: {
    trackId: string;
    url: string;
    mimeType: string | null;
    suggestedFileName: string;
    coverUrl?: string | null;
  }) => Promise<DownloadFileResult>;
  cancelDownload: (trackId: string) => Promise<void>;
  deleteFile: (trackId: string) => Promise<void>;
  getLocalUri: (trackId: string) => Promise<string | null>;
  getLocalCoverUri: (trackId: string) => Promise<string | null>;
  getStorageUsage: () => Promise<StorageUsageInfo>;
  saveMetadata: (snapshot: OfflineMetadataSnapshot) => Promise<void>;
  loadMetadata: () => Promise<OfflineMetadataSnapshot | null>;
  clearAll: () => Promise<void>;
  onDownloadProgress: (cb: (info: DownloadProgressInfo) => void) => () => void;
}

export interface SonusDesktopBridge {
  platform: string;
  hostname?: string;
  cast?: SonusDesktopCastBridge;
  offline?: SonusDesktopOfflineBridge;
}

declare global {
  interface Window {
    sonusDesktop?: SonusDesktopBridge;
  }
}
