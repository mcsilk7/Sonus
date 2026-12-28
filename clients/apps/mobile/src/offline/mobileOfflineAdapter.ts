import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import type {
  DownloadFileParams,
  DownloadFileResult,
  OfflineMetadataSnapshot,
  OfflinePlatformAdapter,
  StorageUsageInfo,
} from '@sonus/shared';

const METADATA_STORAGE_KEY = 'sonus.mobile.offline.metadata.v1';

function getBaseDir(): string {
  const root = FileSystem.documentDirectory ?? FileSystem.cacheDirectory;
  if (!root) {
    throw new Error('Brak dostępu do lokalnej pamięci urządzenia');
  }
  return `${root}sonus-offline/`;
}

function getAudioDir(): string {
  return `${getBaseDir()}audio/`;
}

function getCoverDir(): string {
  return `${getBaseDir()}covers/`;
}

function extensionFromMimeOrName(mimeType: string | null, suggestedName?: string): string {
  const lowerMime = (mimeType ?? '').toLowerCase();
  if (lowerMime.includes('webm')) return 'webm';
  if (lowerMime.includes('mp4') || lowerMime.includes('m4a') || lowerMime.includes('aac')) {
    return 'm4a';
  }
  if (lowerMime.includes('ogg') || lowerMime.includes('opus')) return 'ogg';
  if (lowerMime.includes('flac')) return 'flac';
  if (lowerMime.includes('wav')) return 'wav';
  if (lowerMime.includes('mpeg') || lowerMime.includes('mp3')) return 'mp3';

  if (suggestedName) {
    const dotIdx = suggestedName.lastIndexOf('.');
    if (dotIdx > 0) {
      const ext = suggestedName.slice(dotIdx + 1).toLowerCase();
      if (/^[a-z0-9]{2,5}$/.test(ext)) {
        return ext;
      }
    }
  }
  return 'mp3';
}

function coverExtensionFromUrl(url: string): string {
  const clean = url.split('?')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'png';
  if (clean.endsWith('.webp')) return 'webp';
  return 'jpg';
}

/**
 * React Native implementation of `OfflinePlatformAdapter` backed by `expo-file-system`
 * (`createDownloadResumable` with `.part` temp files) and `AsyncStorage` for metadata.
 */
export class MobileOfflineAdapter implements OfflinePlatformAdapter {
  private readonly activeDownloads = new Map<string, FileSystem.DownloadResumable>();
  private initialized = false;

  private async ensureDirs(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await FileSystem.makeDirectoryAsync(getAudioDir(), { intermediates: true });
    await FileSystem.makeDirectoryAsync(getCoverDir(), { intermediates: true });
    await this.cleanupOrphanPartFiles();
    this.initialized = true;
  }

  private async cleanupOrphanPartFiles(): Promise<void> {
    for (const dir of [getAudioDir(), getCoverDir()]) {
      try {
        const names = await FileSystem.readDirectoryAsync(dir);
        for (const name of names) {
          if (name.endsWith('.part')) {
            await FileSystem.deleteAsync(`${dir}${name}`, { idempotent: true });
          }
        }
      } catch {
        // Ignore if directory does not exist yet
      }
    }
  }

  async downloadFile(params: DownloadFileParams): Promise<DownloadFileResult> {
    await this.ensureDirs();
    const trackId = params.trackId.trim();

    await this.cancelDownload(trackId);
    await this.deleteMatchingFiles(getAudioDir(), trackId);

    const ext = extensionFromMimeOrName(params.mimeType, params.suggestedFileName);
    const finalPath = `${getAudioDir()}${trackId}.${ext}`;
    const partPath = `${finalPath}.part`;

    let lastEmitTs = 0;

    const resumable = FileSystem.createDownloadResumable(
      params.url,
      partPath,
      {},
      (progressData) => {
        const now = Date.now();
        if (now - lastEmitTs < 120) {
          return;
        }
        lastEmitTs = now;
        const written = progressData.totalBytesWritten ?? 0;
        const expected =
          progressData.totalBytesExpectedToWrite > 0
            ? progressData.totalBytesExpectedToWrite
            : null;
        const percent = expected
          ? Math.min(99, Math.round((written / expected) * 100))
          : Math.min(95, Math.round(written / 50_000));
        params.onProgress?.({
          trackId,
          progress: percent,
          bytesDownloaded: written,
          totalBytes: expected,
        });
      }
    );

    this.activeDownloads.set(trackId, resumable);

    try {
      const result = await resumable.downloadAsync();
      if (!result || (result.status !== 200 && result.status !== 206)) {
        throw new Error(
          `Serwer zwrócił błąd HTTP ${result?.status ?? 'nieznany'} podczas pobierania`
        );
      }

      const info = await FileSystem.getInfoAsync(partPath);
      if (!info.exists || info.size <= 0) {
        throw new Error('Pobrany plik audio jest pusty');
      }

      await FileSystem.moveAsync({ from: partPath, to: finalPath });

      // Download cover art (best-effort)
      let localCoverUri: string | null = null;
      let coverSizeBytes = 0;
      if (params.coverUrl) {
        const cover = await this.downloadCover(trackId, params.coverUrl);
        if (cover) {
          localCoverUri = cover.uri;
          coverSizeBytes = cover.size;
        }
      }

      params.onProgress?.({
        trackId,
        progress: 100,
        bytesDownloaded: info.size,
        totalBytes: info.size,
      });

      const responseMime =
        result.headers?.['content-type'] ??
        result.headers?.['Content-Type'] ??
        params.mimeType;

      return {
        localUri: finalPath,
        localCoverUri,
        fileSizeBytes: info.size,
        coverSizeBytes,
        mimeType: responseMime,
      };
    } catch (err) {
      await FileSystem.deleteAsync(partPath, { idempotent: true }).catch(() => {});
      throw err;
    } finally {
      if (this.activeDownloads.get(trackId) === resumable) {
        this.activeDownloads.delete(trackId);
      }
    }
  }

  async cancelDownload(trackId: string): Promise<void> {
    const active = this.activeDownloads.get(trackId);
    if (active) {
      this.activeDownloads.delete(trackId);
      try {
        await active.cancelAsync();
      } catch {
        // Ignore if already finished or cancelled
      }
    }
    await this.deleteMatchingPartFiles(getAudioDir(), trackId);
    await this.deleteMatchingPartFiles(getCoverDir(), trackId);
  }

  async deleteFile(trackId: string): Promise<void> {
    await this.cancelDownload(trackId);
    await this.deleteMatchingFiles(getAudioDir(), trackId);
    await this.deleteMatchingFiles(getCoverDir(), trackId);
  }

  async getLocalUri(trackId: string): Promise<string | null> {
    return this.findTrackFile(getAudioDir(), trackId);
  }

  async getLocalCoverUri(trackId: string): Promise<string | null> {
    return this.findTrackFile(getCoverDir(), trackId);
  }

  async getStorageUsage(): Promise<StorageUsageInfo> {
    await this.ensureDirs();
    const audioStats = await this.measureDir(getAudioDir());
    const coverStats = await this.measureDir(getCoverDir());
    return {
      totalBytes: audioStats.bytes + coverStats.bytes,
      audioBytes: audioStats.bytes,
      coverBytes: coverStats.bytes,
      trackCount: audioStats.count,
    };
  }

  async saveMetadata(snapshot: OfflineMetadataSnapshot): Promise<void> {
    await AsyncStorage.setItem(METADATA_STORAGE_KEY, JSON.stringify(snapshot));
  }

  async loadMetadata(): Promise<OfflineMetadataSnapshot | null> {
    await this.ensureDirs().catch(() => {});
    try {
      const raw = await AsyncStorage.getItem(METADATA_STORAGE_KEY);
      if (!raw) {
        return null;
      }
      return JSON.parse(raw) as OfflineMetadataSnapshot;
    } catch {
      return null;
    }
  }

  async clearAll(): Promise<void> {
    for (const [id, task] of this.activeDownloads.entries()) {
      this.activeDownloads.delete(id);
      await task.cancelAsync().catch(() => {});
    }
    for (const dir of [getAudioDir(), getCoverDir()]) {
      try {
        const names = await FileSystem.readDirectoryAsync(dir);
        for (const name of names) {
          await FileSystem.deleteAsync(`${dir}${name}`, { idempotent: true });
        }
      } catch {
        // Ignore if dir missing
      }
    }
  }

  private async downloadCover(
    trackId: string,
    coverUrl: string
  ): Promise<{ uri: string; size: number } | null> {
    const ext = coverExtensionFromUrl(coverUrl);
    const finalPath = `${getCoverDir()}${trackId}.${ext}`;
    const partPath = `${finalPath}.part`;
    try {
      await this.deleteMatchingFiles(getCoverDir(), trackId);
      const res = await FileSystem.downloadAsync(coverUrl, partPath);
      if (res.status !== 200) {
        await FileSystem.deleteAsync(partPath, { idempotent: true });
        return null;
      }
      const info = await FileSystem.getInfoAsync(partPath);
      if (!info.exists || info.size <= 0) {
        await FileSystem.deleteAsync(partPath, { idempotent: true });
        return null;
      }
      await FileSystem.moveAsync({ from: partPath, to: finalPath });
      return { uri: finalPath, size: info.size };
    } catch {
      await FileSystem.deleteAsync(partPath, { idempotent: true }).catch(() => {});
      return null;
    }
  }

  private async findTrackFile(dir: string, trackId: string): Promise<string | null> {
    try {
      const names = await FileSystem.readDirectoryAsync(dir);
      const prefix = `${trackId}.`;
      const match = names.find((n) => n.startsWith(prefix) && !n.endsWith('.part'));
      if (!match) {
        return null;
      }
      const fullPath = `${dir}${match}`;
      const info = await FileSystem.getInfoAsync(fullPath);
      return info.exists ? fullPath : null;
    } catch {
      return null;
    }
  }

  private async deleteMatchingFiles(dir: string, trackId: string): Promise<void> {
    try {
      const names = await FileSystem.readDirectoryAsync(dir);
      const prefix = `${trackId}.`;
      for (const name of names) {
        if (name.startsWith(prefix)) {
          await FileSystem.deleteAsync(`${dir}${name}`, { idempotent: true });
        }
      }
    } catch {
      // Ignore
    }
  }

  private async deleteMatchingPartFiles(dir: string, trackId: string): Promise<void> {
    try {
      const names = await FileSystem.readDirectoryAsync(dir);
      const prefix = `${trackId}.`;
      for (const name of names) {
        if (name.startsWith(prefix) && name.endsWith('.part')) {
          await FileSystem.deleteAsync(`${dir}${name}`, { idempotent: true });
        }
      }
    } catch {
      // Ignore
    }
  }

  private async measureDir(dir: string): Promise<{ bytes: number; count: number }> {
    let bytes = 0;
    let count = 0;
    try {
      const names = await FileSystem.readDirectoryAsync(dir);
      for (const name of names) {
        if (name.endsWith('.part')) {
          continue;
        }
        const info = await FileSystem.getInfoAsync(`${dir}${name}`);
        if (info.exists && !info.isDirectory) {
          bytes += info.size ?? 0;
          count += 1;
        }
      }
    } catch {
      // Ignore
    }
    return { bytes, count };
  }
}
