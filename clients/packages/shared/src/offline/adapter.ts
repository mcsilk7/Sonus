import type { OfflineHistoryEntry, PlaylistDetail, Track, User } from '../types';

export type DownloadTaskStatus = 'queued' | 'downloading' | 'completed' | 'failed';

export interface DownloadProgressInfo {
  trackId: string;
  progress: number; // 0..100
  bytesDownloaded: number;
  totalBytes: number | null;
}

export interface DownloadFileParams {
  trackId: string;
  url: string;
  mimeType: string | null;
  suggestedFileName: string;
  coverUrl?: string | null;
  onProgress?: (info: DownloadProgressInfo) => void;
}

export interface DownloadFileResult {
  localUri: string;
  localCoverUri: string | null;
  fileSizeBytes: number;
  coverSizeBytes: number;
  mimeType: string | null;
}

export interface StorageUsageInfo {
  totalBytes: number;
  audioBytes: number;
  coverBytes: number;
  trackCount: number;
}

export interface DownloadedTrackRecord {
  track: Track;
  localUri: string;
  localCoverUri: string | null;
  fileSizeBytes: number;
  coverSizeBytes: number;
  mimeType: string | null;
  downloadedAt: string;
}

export interface DownloadedPlaylistRecord {
  id: string;
  ownerId: string;
  ownerUsername: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  isPublic: boolean;
  trackIds: string[];
  downloadedAt: string;
}

export interface PendingHistoryEvent extends OfflineHistoryEntry {
  id: string;
}

export interface OfflineMetadataSnapshot {
  version: 1;
  manualOfflineMode: boolean;
  cachedUser: User | null;
  downloadedTracks: Record<string, DownloadedTrackRecord>;
  downloadedPlaylists: Record<string, DownloadedPlaylistRecord>;
  pendingHistoryEvents: PendingHistoryEvent[];
}

export interface DownloadTaskState {
  trackId: string;
  track: Track;
  status: DownloadTaskStatus;
  progress: number;
  bytesDownloaded: number;
  totalBytes: number | null;
  error: string | null;
}

/**
 * Platform-specific storage and file I/O adapter injected into `@sonus/shared`'s offline engine.
 * Implemented separately by Electron Main Process (`apps/desktop`) and React Native (`apps/mobile`).
 */
export interface OfflinePlatformAdapter {
  downloadFile(params: DownloadFileParams): Promise<DownloadFileResult>;
  cancelDownload?(trackId: string): Promise<void>;
  deleteFile(trackId: string): Promise<void>;
  getLocalUri(trackId: string): Promise<string | null>;
  getLocalCoverUri?(trackId: string): Promise<string | null>;
  getStorageUsage(): Promise<StorageUsageInfo>;
  saveMetadata(snapshot: OfflineMetadataSnapshot): Promise<void>;
  loadMetadata(): Promise<OfflineMetadataSnapshot | null>;
  clearAll?(): Promise<void>;
}

export type OfflineStorageAdapter = OfflinePlatformAdapter;

export function createPlaylistRecordFromDetail(
  detail: PlaylistDetail
): DownloadedPlaylistRecord {
  return {
    id: detail.id,
    ownerId: detail.ownerId,
    ownerUsername: detail.ownerUsername,
    name: detail.name,
    description: detail.description,
    coverUrl: detail.coverUrl,
    isPublic: detail.isPublic,
    trackIds: detail.tracks.map((item) => item.track.id),
    downloadedAt: new Date().toISOString(),
  };
}

/**
 * Lightweight in-memory fallback adapter used when running Desktop UI in a plain browser
 * without Electron IPC or during unit tests.
 */
export class MemoryOfflineAdapter implements OfflinePlatformAdapter {
  private metadata: OfflineMetadataSnapshot | null = null;
  private files = new Map<string, { uri: string; size: number }>();

  async downloadFile(params: DownloadFileParams): Promise<DownloadFileResult> {
    params.onProgress?.({
      trackId: params.trackId,
      progress: 100,
      bytesDownloaded: 0,
      totalBytes: 0,
    });
    this.files.set(params.trackId, { uri: params.url, size: 0 });
    return {
      localUri: params.url,
      localCoverUri: params.coverUrl ?? null,
      fileSizeBytes: 0,
      coverSizeBytes: 0,
      mimeType: params.mimeType,
    };
  }

  async deleteFile(trackId: string): Promise<void> {
    this.files.delete(trackId);
  }

  async getLocalUri(trackId: string): Promise<string | null> {
    return this.files.get(trackId)?.uri ?? null;
  }

  async getStorageUsage(): Promise<StorageUsageInfo> {
    let total = 0;
    for (const entry of this.files.values()) {
      total += entry.size;
    }
    return {
      totalBytes: total,
      audioBytes: total,
      coverBytes: 0,
      trackCount: this.files.size,
    };
  }

  async saveMetadata(snapshot: OfflineMetadataSnapshot): Promise<void> {
    this.metadata = snapshot;
  }

  async loadMetadata(): Promise<OfflineMetadataSnapshot | null> {
    return this.metadata;
  }

  async clearAll(): Promise<void> {
    this.files.clear();
    if (this.metadata) {
      this.metadata = {
        ...this.metadata,
        downloadedTracks: {},
        downloadedPlaylists: {},
      };
    }
  }
}
