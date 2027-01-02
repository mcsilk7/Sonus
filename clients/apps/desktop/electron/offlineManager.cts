import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

export interface ElectronDownloadParams {
  trackId: string;
  url: string;
  mimeType: string | null;
  suggestedFileName: string;
  coverUrl?: string | null;
}

export interface ElectronDownloadProgress {
  trackId: string;
  progress: number;
  bytesDownloaded: number;
  totalBytes: number | null;
}

export interface ElectronDownloadResult {
  localUri: string;
  localCoverUri: string | null;
  fileSizeBytes: number;
  coverSizeBytes: number;
  mimeType: string | null;
}

export interface ElectronStorageUsage {
  totalBytes: number;
  audioBytes: number;
  coverBytes: number;
  trackCount: number;
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;

function sanitizeId(raw: string): string {
  const trimmed = raw.trim();
  if (!SAFE_ID_REGEX.test(trimmed)) {
    throw new Error('Nieprawidłowy identyfikator utworu');
  }
  return trimmed;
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
    const ext = path.extname(suggestedName).replace(/^\./, '').toLowerCase();
    if (/^[a-z0-9]{2,5}$/.test(ext)) {
      return ext;
    }
  }
  return 'mp3';
}

function mimeTypeForExtension(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.mp3':
      return 'audio/mpeg';
    case '.webm':
      return 'audio/webm';
    case '.m4a':
    case '.mp4':
      return 'audio/mp4';
    case '.ogg':
    case '.opus':
      return 'audio/ogg';
    case '.flac':
      return 'audio/flac';
    case '.wav':
      return 'audio/wav';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
}

function coverExtensionFromMime(contentType: string | null, url: string): string {
  const lower = (contentType ?? '').toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  const cleanUrl = url.split('?')[0].toLowerCase();
  if (cleanUrl.endsWith('.png')) return 'png';
  if (cleanUrl.endsWith('.webp')) return 'webp';
  return 'jpg';
}

function parseByteRange(
  rangeHeader: string,
  totalSize: number
): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) {
    return null;
  }
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) {
    return null;
  }
  if (!rawStart) {
    const suffixLen = Number(rawEnd);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
      return null;
    }
    return { start: Math.max(0, totalSize - suffixLen), end: totalSize - 1 };
  }
  const start = Number(rawStart);
  const end = rawEnd ? Math.min(Number(rawEnd), totalSize - 1) : totalSize - 1;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= totalSize ||
    end < start
  ) {
    return null;
  }
  return { start, end };
}

/**
 * Electron Main Process offline storage manager.
 * - Persists downloaded audio & cover art inside `<userData>/offline/`
 * - Uses temporary `.part` files and cleans them up on failure, cancellation, or startup
 * - Serves `sonus-offline://<trackId>` (and `sonus-offline://cover/<trackId>`) with full HTTP 206 Range support
 */
export class OfflineStorageManager {
  private readonly baseDir: string;
  private readonly audioDir: string;
  private readonly coverDir: string;
  private readonly metadataPath: string;
  private readonly activeControllers = new Map<string, AbortController>();

  constructor(offlineBaseDir: string, useDirectPath = false) {
    this.baseDir = useDirectPath ? offlineBaseDir : path.join(offlineBaseDir, 'offline');
    this.audioDir = path.join(this.baseDir, 'audio');
    this.coverDir = path.join(this.baseDir, 'covers');
    this.metadataPath = path.join(this.baseDir, 'metadata.json');
  }

  async initialize(): Promise<void> {
    await fs.promises.mkdir(this.audioDir, { recursive: true });
    await fs.promises.mkdir(this.coverDir, { recursive: true });
    await this.cleanupOrphanPartFiles();
  }

  async cleanupOrphanPartFiles(): Promise<void> {
    for (const dir of [this.audioDir, this.coverDir]) {
      const entries = await fs.promises.readdir(dir).catch(() => [] as string[]);
      for (const name of entries) {
        if (name.endsWith('.part')) {
          await fs.promises.unlink(path.join(dir, name)).catch(() => {});
        }
      }
    }
  }

  async downloadFile(
    params: ElectronDownloadParams,
    onProgress: (info: ElectronDownloadProgress) => void
  ): Promise<ElectronDownloadResult> {
    await this.initialize();
    const trackId = sanitizeId(params.trackId);

    // Abort any existing download for the same track
    await this.cancelDownload(trackId);

    const controller = new AbortController();
    this.activeControllers.set(trackId, controller);

    let partPath: string | null = null;
    try {
      const response = await fetch(params.url, { signal: controller.signal });
      if (!response.ok || !response.body) {
        throw new Error(`Serwer zwrócił błąd HTTP ${response.status} podczas pobierania audio`);
      }

      const contentType = response.headers.get('content-type') || params.mimeType;
      const contentLenHeader = response.headers.get('content-length');
      const totalBytes =
        contentLenHeader && Number.isFinite(Number(contentLenHeader)) && Number(contentLenHeader) > 0
          ? Number(contentLenHeader)
          : null;

      const ext = extensionFromMimeOrName(contentType, params.suggestedFileName);
      // Remove any older extension file for this trackId
      await this.deleteMatchingFiles(this.audioDir, trackId);

      const finalPath = path.join(this.audioDir, `${trackId}.${ext}`);
      partPath = `${finalPath}.part`;

      const writeStream = fs.createWriteStream(partPath);
      const reader = response.body.getReader();

      let bytesDownloaded = 0;
      let lastEmitTs = 0;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          if (!value || value.byteLength === 0) {
            continue;
          }

          bytesDownloaded += value.byteLength;
          if (!writeStream.write(value)) {
            await new Promise<void>((resolve, reject) => {
              writeStream.once('drain', resolve);
              writeStream.once('error', reject);
            });
          }

          const now = Date.now();
          if (now - lastEmitTs >= 120) {
            lastEmitTs = now;
            const progress = totalBytes
              ? Math.min(99, Math.round((bytesDownloaded / totalBytes) * 100))
              : Math.min(95, Math.round(bytesDownloaded / 50_000));
            onProgress({
              trackId,
              progress,
              bytesDownloaded,
              totalBytes,
            });
          }
        }

        await new Promise<void>((resolve, reject) => {
          writeStream.on('finish', resolve);
          writeStream.on('error', reject);
          writeStream.end();
        });
      } catch (streamErr) {
        writeStream.destroy();
        throw streamErr;
      }

      const stat = await fs.promises.stat(partPath);
      if (stat.size <= 0) {
        throw new Error('Pobrany plik audio jest pusty');
      }

      await fs.promises.rename(partPath, finalPath);
      partPath = null;

      // Download cover art (best-effort)
      let localCoverUri: string | null = null;
      let coverSizeBytes = 0;
      if (params.coverUrl) {
        const cover = await this.downloadCover(trackId, params.coverUrl, controller.signal);
        if (cover) {
          localCoverUri = `sonus-offline://cover/${trackId}`;
          coverSizeBytes = cover.size;
        }
      }

      onProgress({
        trackId,
        progress: 100,
        bytesDownloaded: stat.size,
        totalBytes: stat.size,
      });

      return {
        localUri: `sonus-offline://${trackId}`,
        localCoverUri,
        fileSizeBytes: stat.size,
        coverSizeBytes,
        mimeType: contentType ?? mimeTypeForExtension(`.${ext}`),
      };
    } catch (err) {
      if (partPath) {
        await fs.promises.unlink(partPath).catch(() => {});
      }
      if (controller.signal.aborted) {
        throw new Error('Pobieranie zostało anulowane');
      }
      throw err;
    } finally {
      if (this.activeControllers.get(trackId) === controller) {
        this.activeControllers.delete(trackId);
      }
    }
  }

  async cancelDownload(trackId: string): Promise<void> {
    const controller = this.activeControllers.get(trackId);
    if (controller) {
      controller.abort();
      this.activeControllers.delete(trackId);
    }
    if (SAFE_ID_REGEX.test(trackId.trim())) {
      await this.deleteMatchingPartFiles(this.audioDir, trackId.trim());
      await this.deleteMatchingPartFiles(this.coverDir, trackId.trim());
    }
  }

  async deleteFile(trackId: string): Promise<void> {
    const safeId = sanitizeId(trackId);
    await this.cancelDownload(safeId);
    await this.deleteMatchingFiles(this.audioDir, safeId);
    await this.deleteMatchingFiles(this.coverDir, safeId);
  }

  async getLocalUri(trackId: string): Promise<string | null> {
    if (!SAFE_ID_REGEX.test(trackId.trim())) {
      return null;
    }
    const found = await this.findTrackFile(this.audioDir, trackId.trim());
    return found ? `sonus-offline://${trackId.trim()}` : null;
  }

  async getLocalCoverUri(trackId: string): Promise<string | null> {
    if (!SAFE_ID_REGEX.test(trackId.trim())) {
      return null;
    }
    const found = await this.findTrackFile(this.coverDir, trackId.trim());
    return found ? `sonus-offline://cover/${trackId.trim()}` : null;
  }

  async getLocalCoverFilePath(trackId: string): Promise<string | null> {
    if (!SAFE_ID_REGEX.test(trackId.trim())) {
      return null;
    }
    return this.findTrackFile(this.coverDir, trackId.trim());
  }

  async getStorageUsage(): Promise<ElectronStorageUsage> {
    await this.initialize();
    const audioStats = await this.measureDirectory(this.audioDir);
    const coverStats = await this.measureDirectory(this.coverDir);
    return {
      totalBytes: audioStats.bytes + coverStats.bytes,
      audioBytes: audioStats.bytes,
      coverBytes: coverStats.bytes,
      trackCount: audioStats.count,
    };
  }

  async saveMetadata(snapshot: unknown): Promise<void> {
    await this.initialize();
    const tmpPath = `${this.metadataPath}.tmp`;
    await fs.promises.writeFile(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
    await fs.promises.rename(tmpPath, this.metadataPath);
  }

  async loadMetadata(): Promise<unknown | null> {
    try {
      const raw = await fs.promises.readFile(this.metadataPath, 'utf8');
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }

  async clearAll(): Promise<void> {
    for (const [id, ctrl] of this.activeControllers.entries()) {
      ctrl.abort();
      this.activeControllers.delete(id);
    }
    for (const dir of [this.audioDir, this.coverDir]) {
      const entries = await fs.promises.readdir(dir).catch(() => [] as string[]);
      for (const name of entries) {
        await fs.promises.unlink(path.join(dir, name)).catch(() => {});
      }
    }
  }

  /**
   * Custom Electron `sonus-offline://` protocol handler supporting:
   * - `sonus-offline://<trackId>` (audio stream)
   * - `sonus-offline://audio/<trackId>` (audio stream)
   * - `sonus-offline://cover/<trackId>` (cover image)
   * Includes full HTTP `Range` (`206 Partial Content`) support so `<audio>` seeking works smoothly.
   */
  async handleProtocolRequest(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      const host = decodeURIComponent(url.hostname || '').trim();
      const pathname = decodeURIComponent(url.pathname || '')
        .replace(/^\/+/, '')
        .trim();

      let targetDir = this.audioDir;
      let trackId = host;

      if (host === 'cover' && pathname) {
        targetDir = this.coverDir;
        trackId = pathname.split('/')[0];
      } else if (host === 'audio' && pathname) {
        targetDir = this.audioDir;
        trackId = pathname.split('/')[0];
      } else if (!host && pathname) {
        trackId = pathname.split('/')[0];
      }

      if (!SAFE_ID_REGEX.test(trackId)) {
        return new Response('Invalid track ID', { status: 400 });
      }

      const filePath = await this.findTrackFile(targetDir, trackId);
      if (!filePath) {
        return new Response('Offline file not found', { status: 404 });
      }

      const stat = await fs.promises.stat(filePath);
      const totalSize = stat.size;
      const mimeType = mimeTypeForExtension(path.extname(filePath));

      const baseHeaders: Record<string, string> = {
        'Content-Type': mimeType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=31536000',
      };

      if (request.method.toUpperCase() === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: {
            ...baseHeaders,
            'Content-Length': String(totalSize),
          },
        });
      }

      const rangeHeader = request.headers.get('range');
      if (rangeHeader) {
        const parsed = parseByteRange(rangeHeader, totalSize);
        if (!parsed) {
          return new Response(null, {
            status: 416,
            headers: {
              ...baseHeaders,
              'Content-Range': `bytes */${totalSize}`,
            },
          });
        }

        const chunkLength = parsed.end - parsed.start + 1;
        const nodeStream = fs.createReadStream(filePath, {
          start: parsed.start,
          end: parsed.end,
        });
        const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;

        return new Response(webStream, {
          status: 206,
          headers: {
            ...baseHeaders,
            'Content-Range': `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
            'Content-Length': String(chunkLength),
          },
        });
      }

      const nodeStream = fs.createReadStream(filePath);
      const webStream = Readable.toWeb(nodeStream) as ReadableStream;
      return new Response(webStream, {
        status: 200,
        headers: {
          ...baseHeaders,
          'Content-Length': String(totalSize),
        },
      });
    } catch {
      return new Response('Offline protocol error', { status: 500 });
    }
  }

  private async downloadCover(
    trackId: string,
    coverUrl: string,
    signal: AbortSignal
  ): Promise<{ path: string; size: number } | null> {
    let partPath: string | null = null;
    try {
      const res = await fetch(coverUrl, { signal });
      if (!res.ok) {
        return null;
      }
      const ext = coverExtensionFromMime(res.headers.get('content-type'), coverUrl);
      await this.deleteMatchingFiles(this.coverDir, trackId);
      const finalPath = path.join(this.coverDir, `${trackId}.${ext}`);
      partPath = `${finalPath}.part`;
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.byteLength === 0) {
        return null;
      }
      await fs.promises.writeFile(partPath, buffer);
      await fs.promises.rename(partPath, finalPath);
      partPath = null;
      return { path: finalPath, size: buffer.byteLength };
    } catch {
      if (partPath) {
        await fs.promises.unlink(partPath).catch(() => {});
      }
      return null;
    }
  }

  private async findTrackFile(dir: string, trackId: string): Promise<string | null> {
    const entries = await fs.promises.readdir(dir).catch(() => [] as string[]);
    const prefix = `${trackId}.`;
    const match = entries.find((name) => name.startsWith(prefix) && !name.endsWith('.part'));
    return match ? path.join(dir, match) : null;
  }

  private async deleteMatchingFiles(dir: string, trackId: string): Promise<void> {
    const entries = await fs.promises.readdir(dir).catch(() => [] as string[]);
    const prefix = `${trackId}.`;
    for (const name of entries) {
      if (name.startsWith(prefix)) {
        await fs.promises.unlink(path.join(dir, name)).catch(() => {});
      }
    }
  }

  private async deleteMatchingPartFiles(dir: string, trackId: string): Promise<void> {
    const entries = await fs.promises.readdir(dir).catch(() => [] as string[]);
    const prefix = `${trackId}.`;
    for (const name of entries) {
      if (name.startsWith(prefix) && name.endsWith('.part')) {
        await fs.promises.unlink(path.join(dir, name)).catch(() => {});
      }
    }
  }

  private async measureDirectory(dir: string): Promise<{ bytes: number; count: number }> {
    const entries = await fs.promises.readdir(dir).catch(() => [] as string[]);
    let bytes = 0;
    let count = 0;
    for (const name of entries) {
      if (name.endsWith('.part')) {
        continue;
      }
      const stat = await fs.promises.stat(path.join(dir, name)).catch(() => null);
      if (stat && stat.isFile()) {
        bytes += stat.size;
        count += 1;
      }
    }
    return { bytes, count };
  }
}
