import {
  MemoryOfflineAdapter,
  type DownloadFileParams,
  type DownloadFileResult,
  type DownloadProgressInfo,
  type OfflineMetadataSnapshot,
  type OfflinePlatformAdapter,
  type StorageUsageInfo,
} from '@sonus/shared';

class ElectronOfflineAdapter implements OfflinePlatformAdapter {
  private readonly progressListeners = new Map<
    string,
    (info: DownloadProgressInfo) => void
  >();
  private unsubProgress: (() => void) | null = null;

  private ensureProgressSubscription(): void {
    const bridge = window.sonusDesktop?.offline;
    if (!bridge || this.unsubProgress) {
      return;
    }
    this.unsubProgress = bridge.onDownloadProgress((info) => {
      const cb = this.progressListeners.get(info.trackId);
      cb?.(info);
    });
  }

  async downloadFile(params: DownloadFileParams): Promise<DownloadFileResult> {
    const bridge = window.sonusDesktop?.offline;
    if (!bridge) {
      throw new Error('Pobieranie offline wymaga aplikacji desktopowej Electron');
    }
    this.ensureProgressSubscription();
    if (params.onProgress) {
      this.progressListeners.set(params.trackId, params.onProgress);
    }
    try {
      return await bridge.downloadFile({
        trackId: params.trackId,
        url: params.url,
        mimeType: params.mimeType,
        suggestedFileName: params.suggestedFileName,
        coverUrl: params.coverUrl,
      });
    } finally {
      this.progressListeners.delete(params.trackId);
    }
  }

  async cancelDownload(trackId: string): Promise<void> {
    this.progressListeners.delete(trackId);
    await window.sonusDesktop?.offline?.cancelDownload(trackId);
  }

  async deleteFile(trackId: string): Promise<void> {
    await window.sonusDesktop?.offline?.deleteFile(trackId);
  }

  async getLocalUri(trackId: string): Promise<string | null> {
    const bridge = window.sonusDesktop?.offline;
    if (!bridge) {
      return null;
    }
    return bridge.getLocalUri(trackId);
  }

  async getLocalCoverUri(trackId: string): Promise<string | null> {
    const bridge = window.sonusDesktop?.offline;
    if (!bridge) {
      return null;
    }
    return bridge.getLocalCoverUri(trackId);
  }

  async getStorageUsage(): Promise<StorageUsageInfo> {
    const bridge = window.sonusDesktop?.offline;
    if (!bridge) {
      return { totalBytes: 0, audioBytes: 0, coverBytes: 0, trackCount: 0 };
    }
    return bridge.getStorageUsage();
  }

  async saveMetadata(snapshot: OfflineMetadataSnapshot): Promise<void> {
    await window.sonusDesktop?.offline?.saveMetadata(snapshot);
  }

  async loadMetadata(): Promise<OfflineMetadataSnapshot | null> {
    const bridge = window.sonusDesktop?.offline;
    if (!bridge) {
      return null;
    }
    return bridge.loadMetadata();
  }

  async clearAll(): Promise<void> {
    await window.sonusDesktop?.offline?.clearAll();
  }
}

export function createDesktopOfflineAdapter(): OfflinePlatformAdapter {
  if (typeof window !== 'undefined' && window.sonusDesktop?.offline) {
    return new ElectronOfflineAdapter();
  }
  return new MemoryOfflineAdapter();
}
