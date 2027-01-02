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
  offline?: SonusDesktopOfflineBridge;
}

declare global {
  interface Window {
    sonusDesktop?: SonusDesktopBridge;
  }
}
