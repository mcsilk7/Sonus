/// <reference types="vite/client" />

import type {
  DownloadFileResult,
  DownloadProgressInfo,
  OfflineMetadataSnapshot,
  StorageUsageInfo,
} from '@sonus/shared';

export interface DesktopDeviceInfo {
  hostname: string;
  platform: string;
}

export interface PickedPlaylistImportFile {
  name: string;
  size: number;
  bytes: Uint8Array;
}

export interface DesktopPreferences {
  minimizeToTrayOnClose: boolean;
}

export type DesktopMediaCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'playpause' }
  | { type: 'stop' }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'seek_relative'; offsetMs: number }
  | { type: 'seek_absolute'; positionMs: number }
  | { type: 'set_volume'; volume: number };

export interface DesktopMediaStatePayload {
  trackId: string | null;
  title: string | null;
  artist: string | null;
  album: string | null;
  coverUrl: string | null;
  durationMs: number;
  positionMs: number;
  playbackStatus: 'Playing' | 'Paused' | 'Stopped';
  volume: number;
  canGoNext: boolean;
  canGoPrevious: boolean;
  canSeek: boolean;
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
  getDeviceInfo?: () => Promise<DesktopDeviceInfo>;
  pickPlaylistImportFile?: () => Promise<PickedPlaylistImportFile | null>;
  onDeepLink?: (cb: (url: string) => void) => () => void;
  prefs?: {
    get: () => Promise<DesktopPreferences>;
    update: (patch: Partial<DesktopPreferences>) => Promise<DesktopPreferences>;
  };
  media?: {
    updateState: (state: DesktopMediaStatePayload) => void;
    onCommand: (cb: (command: DesktopMediaCommand) => void) => () => void;
  };
  offline?: SonusDesktopOfflineBridge;
}

declare global {
  interface Window {
    sonusDesktop?: SonusDesktopBridge;
  }
}
