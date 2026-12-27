import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Bonjour, type Browser } from 'bonjour-service';
import { Client as CastClient, DefaultMediaReceiver, type CastMediaPlayer } from 'castv2-client';

export type NearbyDeviceKind = 'sonus' | 'chromecast' | 'dlna';

export interface NearbyDevice {
  id: string;
  name: string;
  host: string;
  port: number;
  kind: NearbyDeviceKind;
  userId?: string;
  model?: string;
  version?: string;
  controlUrl?: string;
  renderingControlUrl?: string;
  source: 'mdns' | 'ssdp' | 'manual';
  lastSeenAt: number;
}

export interface CastAudioMedia {
  url: string;
  title: string;
  artist: string;
  album?: string | null;
  coverUrl?: string | null;
  mimeType?: string | null;
  durationMs?: number;
  positionMs?: number;
}

interface ActiveProxyStream {
  token: string;
  filePath: string;
  fileSize: number;
  mimeType: string;
}

const DEFAULT_CAST_PROXY_PORT = 47891;
const SSDP_ADDRESS = '239.255.255.250';
const SSDP_PORT = 1900;
const SSDP_SEARCH_TARGETS = [
  'urn:schemas-upnp-org:device:MediaRenderer:1',
  'urn:schemas-upnp-org:service:AVTransport:1',
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatDlnaTime(positionMs: number): string {
  const totalSec = Math.max(0, Math.floor(positionMs / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function pickIpv4(addresses?: string[], fallback?: string): string | null {
  if (Array.isArray(addresses)) {
    const ipv4 = addresses.find((a) => /^\d{1,3}(\.\d{1,3}){3}$/.test(a));
    if (ipv4) {
      return ipv4;
    }
  }
  if (fallback && /^\d{1,3}(\.\d{1,3}){3}$/.test(fallback)) {
    return fallback;
  }
  return fallback?.trim() || null;
}

function extractXmlTag(xml: string, tagName: string): string | null {
  const regex = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = xml.match(regex);
  return match ? match[1].trim() : null;
}

function extractServiceControlUrl(
  xml: string,
  serviceTypeSubstr: string,
  baseUrl: string
): string | null {
  const serviceRegex = /<service\b[^>]*>([\s\S]*?)<\/service>/gi;
  let match: RegExpExecArray | null;
  while ((match = serviceRegex.exec(xml)) !== null) {
    const block = match[1];
    if (block.toLowerCase().includes(serviceTypeSubstr.toLowerCase())) {
      const ctrl = extractXmlTag(block, 'controlURL');
      if (ctrl) {
        try {
          return new URL(ctrl, baseUrl).toString();
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function isLikelyMp3Buffer(buf: Buffer): boolean {
  if (buf.length < 4) {
    return false;
  }
  // ID3v2 header ("ID3")
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    return true;
  }
  // MPEG Audio frame sync (11 set bits: 0xFF followed by 0xE0 mask)
  return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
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
    const start = Math.max(0, totalSize - suffixLen);
    return { start, end: totalSize - 1 };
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
 * Discovers devices on the same LAN Wi-Fi network (explicitly bound to the physical LAN interface
 * so Docker bridge interfaces do not swallow mDNS/SSDP traffic):
 * - Other Sonus apps (`_sonus._tcp`)
 * - Chromecast / Google TV / Android TV (`_googlecast._tcp`)
 * - Smart TVs & speakers via DLNA / UPnP MediaRenderer (SSDP multicast)
 *
 * Includes a built-in LAN HTTP audio proxy (preserving MinIO/R2 SigV4 signatures and transcoding
 * WebM/Opus to universal MP3 via ffmpeg when needed by Smart TVs).
 */
export class LanDeviceAndCastManager {
  private readonly getSelfInfo: () => { deviceName: string; host: string; port: number };
  private readonly onChanged: () => void;

  private bonjour: Bonjour | null = null;
  private sonusBrowser: Browser | null = null;
  private castBrowser: Browser | null = null;
  private ssdpTimer: ReturnType<typeof setInterval> | null = null;

  private proxyServer: http.Server | null = null;
  private proxyPort = DEFAULT_CAST_PROXY_PORT;
  private activeProxyStream: ActiveProxyStream | null = null;
  private activeFfmpegProcesses = new Set<ChildProcess>();

  private devices = new Map<string, NearbyDevice>();
  private activeCastDevice: NearbyDevice | null = null;

  private castClient: CastClient | null = null;
  private castPlayer: CastMediaPlayer | null = null;

  constructor(
    getSelfInfo: () => { deviceName: string; host: string; port: number },
    onChanged: () => void
  ) {
    this.getSelfInfo = getSelfInfo;
    this.onChanged = onChanged;
  }

  startDiscovery(): void {
    this.stopDiscovery();
    const lanHost = this.getSelfInfo().host;

    try {
      const bonjourOpts = (
        lanHost && lanHost !== '127.0.0.1' ? { interface: lanHost } : {}
      ) as ConstructorParameters<typeof Bonjour>[0];
      this.bonjour = new Bonjour(bonjourOpts);

      // 1. Discover other Sonus apps in LAN
      this.sonusBrowser = this.bonjour.find({ type: 'sonus', protocol: 'tcp' }, (svc) => {
        const host = pickIpv4(svc.addresses, svc.referer?.address ?? svc.host);
        if (!host) {
          return;
        }
        const self = this.getSelfInfo();
        const port = svc.port || 47890;
        const txt = (svc.txt ?? {}) as Record<string, string>;
        const name = txt.deviceName?.trim() || svc.name?.trim() || `Sonus (${host})`;

        if (name === self.deviceName && port === self.port) {
          return;
        }

        const id = `sonus:${host}:${port}`;
        this.upsertDevice({
          id,
          name,
          host,
          port,
          kind: 'sonus',
          userId: txt.userId?.trim() || undefined,
          version: txt.version,
          source: 'mdns',
          lastSeenAt: Date.now(),
        });
      });

      // 2. Discover Chromecast / Google TV / Android TV
      this.castBrowser = this.bonjour.find({ type: 'googlecast', protocol: 'tcp' }, (svc) => {
        const host = pickIpv4(svc.addresses, svc.referer?.address ?? svc.host);
        if (!host) {
          return;
        }
        const port = svc.port || 8009;
        const txt = (svc.txt ?? {}) as Record<string, string>;
        const friendlyName = txt.fn?.trim() || svc.name?.trim() || `TV (${host})`;
        const model = txt.md?.trim() || 'Google Cast';
        const id = `chromecast:${txt.id || `${host}:${port}`}`;

        this.upsertDevice({
          id,
          name: friendlyName,
          host,
          port,
          kind: 'chromecast',
          model,
          source: 'mdns',
          lastSeenAt: Date.now(),
        });
      });
    } catch {
      // Non-fatal if mDNS browser cannot bind
    }

    // 3. Discover DLNA / UPnP Smart TVs on the physical LAN interface
    void this.scanSsdpOnce();
    this.ssdpTimer = setInterval(() => {
      void this.scanSsdpOnce();
    }, 25_000);
  }

  refreshDiscovery(): void {
    void this.scanSsdpOnce();
    try {
      this.sonusBrowser?.update();
      this.castBrowser?.update();
    } catch {
      this.startDiscovery();
    }
  }

  stopDiscovery(): void {
    if (this.ssdpTimer) {
      clearInterval(this.ssdpTimer);
      this.ssdpTimer = null;
    }
    try {
      this.sonusBrowser?.stop();
      this.castBrowser?.stop();
      this.bonjour?.destroy();
    } catch {
      // Ignore cleanup errors
    }
    this.sonusBrowser = null;
    this.castBrowser = null;
    this.bonjour = null;
  }

  getDevices(): NearbyDevice[] {
    return Array.from(this.devices.values()).sort((a, b) => {
      if (a.kind !== b.kind) {
        const order: Record<NearbyDeviceKind, number> = {
          sonus: 0,
          chromecast: 1,
          dlna: 2,
        };
        return order[a.kind] - order[b.kind];
      }
      return a.name.localeCompare(b.name);
    });
  }

  getActiveCastDevice(): NearbyDevice | null {
    return this.activeCastDevice ? { ...this.activeCastDevice } : null;
  }

  async castMediaToDevice(deviceId: string, media: CastAudioMedia): Promise<NearbyDevice> {
    const target = this.devices.get(deviceId);
    if (!target) {
      throw new Error('Wybrane urządzenie nie jest już dostępne w sieci.');
    }
    if (target.kind === 'sonus') {
      throw new Error('Urządzenia Sonus łączą się automatycznie przez Sonus Connect.');
    }

    if (this.activeCastDevice && this.activeCastDevice.id !== target.id) {
      await this.stopCast();
    }

    await this.ensureProxyServer();
    const token = crypto.randomBytes(12).toString('hex');

    // Always prepare a real, seekable, universal CBR MP3 file (audio-only, no video/art streams)
    // so Smart TVs receive exact Content-Length + HTTP 206 Range support and never reject format.
    const prepared = await this.prepareUniversalMp3(token, media);

    this.cleanupActiveProxyFile();
    this.activeProxyStream = {
      token,
      filePath: prepared.filePath,
      fileSize: prepared.fileSize,
      mimeType: 'audio/mpeg',
    };

    const lanHost = this.getSelfInfo().host;
    const proxyUrl = `http://${lanHost}:${this.proxyPort}/cast/${token}.mp3`;

    const preparedMedia: CastAudioMedia = {
      ...media,
      url: proxyUrl,
      mimeType: 'audio/mpeg',
    };

    if (target.kind === 'chromecast') {
      await this.castToChromecast(target, preparedMedia);
    } else if (target.kind === 'dlna') {
      await this.castToDlna(target, preparedMedia, prepared.fileSize);
    }

    this.activeCastDevice = target;
    this.onChanged();
    return target;
  }

  async pauseCast(): Promise<void> {
    const target = this.activeCastDevice;
    if (!target) {
      return;
    }
    if (target.kind === 'chromecast' && this.castPlayer) {
      await new Promise<void>((resolve) => {
        this.castPlayer?.pause(() => resolve());
      });
    } else if (target.kind === 'dlna' && target.controlUrl) {
      await this.sendDlnaSoap(
        target.controlUrl,
        'urn:schemas-upnp-org:service:AVTransport:1',
        'Pause',
        '<InstanceID>0</InstanceID>'
      );
    }
  }

  async resumeCast(): Promise<void> {
    const target = this.activeCastDevice;
    if (!target) {
      return;
    }
    if (target.kind === 'chromecast' && this.castPlayer) {
      await new Promise<void>((resolve) => {
        this.castPlayer?.play(() => resolve());
      });
    } else if (target.kind === 'dlna' && target.controlUrl) {
      await this.sendDlnaSoap(
        target.controlUrl,
        'urn:schemas-upnp-org:service:AVTransport:1',
        'Play',
        '<InstanceID>0</InstanceID><Speed>1</Speed>'
      );
    }
  }

  async seekCast(positionMs: number): Promise<void> {
    const target = this.activeCastDevice;
    if (!target) {
      return;
    }
    if (target.kind === 'chromecast' && this.castPlayer) {
      await new Promise<void>((resolve) => {
        this.castPlayer?.seek(Math.max(0, positionMs / 1000), () => resolve());
      });
    } else if (target.kind === 'dlna' && target.controlUrl) {
      await this.sendDlnaSoap(
        target.controlUrl,
        'urn:schemas-upnp-org:service:AVTransport:1',
        'Seek',
        `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatDlnaTime(positionMs)}</Target>`
      );
    }
  }

  async setCastVolume(volume: number): Promise<void> {
    const clamped = Math.min(1, Math.max(0, volume));
    const target = this.activeCastDevice;
    if (!target) {
      return;
    }
    if (target.kind === 'chromecast' && this.castClient) {
      await new Promise<void>((resolve) => {
        this.castClient?.setVolume({ level: clamped, muted: clamped === 0 }, () => resolve());
      });
    } else if (target.kind === 'dlna' && target.renderingControlUrl) {
      const volPct = Math.round(clamped * 100);
      await this.sendDlnaSoap(
        target.renderingControlUrl,
        'urn:schemas-upnp-org:service:RenderingControl:1',
        'SetVolume',
        `<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>${volPct}</DesiredVolume>`
      );
    }
  }

  async stopCast(): Promise<void> {
    const target = this.activeCastDevice;
    this.activeCastDevice = null;
    this.killActiveFfmpeg();
    this.cleanupActiveProxyFile();

    if (target?.kind === 'chromecast') {
      try {
        this.castPlayer?.stop();
      } catch {
        // Ignore stop errors
      }
      try {
        this.castClient?.close();
      } catch {
        // Ignore close errors
      }
      this.castPlayer = null;
      this.castClient = null;
    } else if (target?.kind === 'dlna' && target.controlUrl) {
      try {
        await this.sendDlnaSoap(
          target.controlUrl,
          'urn:schemas-upnp-org:service:AVTransport:1',
          'Stop',
          '<InstanceID>0</InstanceID>'
        );
      } catch {
        // Ignore stop error if TV already disconnected
      }
    }

    this.onChanged();
  }

  closeProxyServer(): void {
    this.killActiveFfmpeg();
    this.cleanupActiveProxyFile();
    if (this.proxyServer) {
      try {
        this.proxyServer.close();
      } catch {
        // Ignore
      }
      this.proxyServer = null;
    }
  }

  private async ensureProxyServer(): Promise<void> {
    if (this.proxyServer) {
      return;
    }

    const bind = (port: number): Promise<http.Server> =>
      new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          void this.handleProxyRequest(req, res);
        });
        srv.once('error', reject);
        srv.listen(port, '0.0.0.0', () => {
          srv.removeListener('error', reject);
          resolve(srv);
        });
      });

    let srv: http.Server;
    try {
      srv = await bind(DEFAULT_CAST_PROXY_PORT);
    } catch {
      srv = await bind(0);
    }

    const addr = srv.address();
    this.proxyPort = typeof addr === 'object' && addr !== null ? addr.port : DEFAULT_CAST_PROXY_PORT;
    this.proxyServer = srv;
  }

  private cleanupActiveProxyFile(): void {
    const prev = this.activeProxyStream;
    this.activeProxyStream = null;
    if (prev?.filePath) {
      void fs.promises.unlink(prev.filePath).catch(() => {
        // Ignore cleanup errors
      });
    }
  }

  private async prepareUniversalMp3(
    token: string,
    media: CastAudioMedia
  ): Promise<{ filePath: string; fileSize: number }> {
    this.killActiveFfmpeg();
    const outPath = path.join(os.tmpdir(), `sonus-cast-${token}.mp3`);

    const ffmpegResult = await new Promise<{ ok: boolean; enoent: boolean; stderr: string }>(
      (resolve) => {
        let stderr = '';
        let settled = false;
        const finish = (res: { ok: boolean; enoent: boolean; stderr: string }) => {
          if (!settled) {
            settled = true;
            resolve(res);
          }
        };

        let ff: ChildProcess;
        try {
          ff = spawn(
            'ffmpeg',
            [
              '-hide_banner',
              '-loglevel',
              'error',
              '-y',
              '-i',
              media.url,
              '-vn',
              '-sn',
              '-dn',
              '-map',
              '0:a:0',
              '-c:a',
              'libmp3lame',
              '-ar',
              '44100',
              '-ac',
              '2',
              '-b:a',
              '192k',
              '-write_xing',
              '0',
              '-id3v2_version',
              '3',
              '-metadata',
              `title=${media.title}`,
              '-metadata',
              `artist=${media.artist}`,
              outPath,
            ],
            { stdio: ['ignore', 'ignore', 'pipe'] }
          );
        } catch (err) {
          const isEnoent = (err as NodeJS.ErrnoException)?.code === 'ENOENT';
          finish({ ok: false, enoent: isEnoent, stderr: String(err) });
          return;
        }

        this.activeFfmpegProcesses.add(ff);
        ff.stderr?.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        ff.on('error', (err: NodeJS.ErrnoException) => {
          this.activeFfmpegProcesses.delete(ff);
          finish({ ok: false, enoent: err.code === 'ENOENT', stderr: err.message });
        });
        ff.on('close', (code) => {
          this.activeFfmpegProcesses.delete(ff);
          finish({ ok: code === 0, enoent: false, stderr: stderr.trim() });
        });
      }
    );

    if (ffmpegResult.ok) {
      const stat = await fs.promises.stat(outPath).catch(() => null);
      if (stat && stat.size > 0) {
        return { filePath: outPath, fileSize: stat.size };
      }
    }

    // Clean up any partial file before attempting direct MP3 fallback
    void fs.promises.unlink(outPath).catch(() => {});

    // Fallback when ffmpeg isn't installed: if the source is ALREADY a genuine MP3, buffer it to disk
    const upstream = await fetch(media.url);
    if (!upstream.ok) {
      throw new Error(`Nie udało się pobrać strumienia audio (HTTP ${upstream.status}).`);
    }
    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const data = Buffer.from(await upstream.arrayBuffer());

    if (data.length > 0 && (contentType.includes('mpeg') || isLikelyMp3Buffer(data))) {
      await fs.promises.writeFile(outPath, data);
      return { filePath: outPath, fileSize: data.length };
    }

    if (ffmpegResult.enoent) {
      throw new Error(
        'Brak programu ffmpeg (zainstaluj: sudo pacman -S ffmpeg), aby skonwertować ten utwór do uniwersalnego audio MP3 dla telewizora.'
      );
    }

    throw new Error(
      ffmpegResult.stderr
        ? `Nie udało się przygotować dźwięku dla telewizora: ${ffmpegResult.stderr}`
        : 'Nie udało się przekonwertować utworu do formatu audio obsługiwanego przez telewizor.'
    );
  }

  private async handleProxyRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const active = this.activeProxyStream;
    const reqUrl = req.url ?? '';
    if (!active || !reqUrl.includes(active.token)) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const baseHeaders: Record<string, string> = {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': active.mimeType,
      'Accept-Ranges': 'bytes',
      'transferMode.dlna.org': 'Streaming',
      'contentFeatures.dlna.org':
        'DLNA.ORG_PN=MP3;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000',
    };

    if (req.method === 'HEAD') {
      res.writeHead(200, {
        ...baseHeaders,
        'Content-Length': String(active.fileSize),
      });
      res.end();
      return;
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const parsed = parseByteRange(rangeHeader, active.fileSize);
      if (!parsed) {
        res.writeHead(416, {
          ...baseHeaders,
          'Content-Range': `bytes */${active.fileSize}`,
        });
        res.end();
        return;
      }

      const chunkSize = parsed.end - parsed.start + 1;
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${parsed.start}-${parsed.end}/${active.fileSize}`,
        'Content-Length': String(chunkSize),
      });

      const stream = fs.createReadStream(active.filePath, {
        start: parsed.start,
        end: parsed.end,
      });
      stream.on('error', () => {
        if (!res.writableEnded) {
          res.end();
        }
      });
      req.on('close', () => stream.destroy());
      stream.pipe(res);
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': String(active.fileSize),
    });
    const stream = fs.createReadStream(active.filePath);
    stream.on('error', () => {
      if (!res.writableEnded) {
        res.end();
      }
    });
    req.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  private killActiveFfmpeg(): void {
    for (const proc of this.activeFfmpegProcesses) {
      try {
        if (!proc.killed) {
          proc.kill('SIGKILL');
        }
      } catch {
        // Ignore
      }
    }
    this.activeFfmpegProcesses.clear();
  }

  private async castToChromecast(
    device: NearbyDevice,
    media: CastAudioMedia
  ): Promise<void> {
    const loadOnPlayer = (player: CastMediaPlayer): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        player.load(
          {
            contentId: media.url,
            contentType: media.mimeType || 'audio/mpeg',
            streamType: 'BUFFERED',
            metadata: {
              type: 0,
              metadataType: 3,
              title: media.title,
              artist: media.artist,
              albumName: media.album ?? undefined,
              images: media.coverUrl ? [{ url: media.coverUrl }] : [],
            },
          },
          {
            autoplay: true,
            currentTime: media.positionMs ? Math.max(0, media.positionMs / 1000) : 0,
          },
          (err) => {
            if (err) {
              reject(err);
            } else {
              resolve();
            }
          }
        );
      });

    if (this.activeCastDevice?.id === device.id && this.castPlayer && this.castClient) {
      try {
        await loadOnPlayer(this.castPlayer);
        return;
      } catch {
        try {
          this.castClient.close();
        } catch {
          // Ignore
        }
        this.castClient = null;
        this.castPlayer = null;
      }
    }

    await new Promise<void>((resolve, reject) => {
      const client = new CastClient();
      let settled = false;

      const finishErr = (err: Error) => {
        if (!settled) {
          settled = true;
          try {
            client.close();
          } catch {
            // Ignore
          }
          reject(err);
        }
      };

      const timeout = setTimeout(() => {
        finishErr(new Error(`Przekroczono czas połączenia z telewizorem „${device.name}”.`));
      }, 10_000);

      client.on('error', (err) => {
        clearTimeout(timeout);
        if (this.castClient === client) {
          this.castClient = null;
          this.castPlayer = null;
        }
        finishErr(err instanceof Error ? err : new Error('Błąd połączenia Google Cast'));
      });

      client.connect({ host: device.host, port: device.port || 8009 }, () => {
        client.launch(DefaultMediaReceiver, (launchErr, player) => {
          if (launchErr || !player) {
            clearTimeout(timeout);
            finishErr(launchErr ?? new Error('Nie udało się uruchomić odbiornika multimediów na TV'));
            return;
          }
          this.castClient = client;
          this.castPlayer = player;
          loadOnPlayer(player)
            .then(() => {
              clearTimeout(timeout);
              if (!settled) {
                settled = true;
                resolve();
              }
            })
            .catch((loadErr) => {
              clearTimeout(timeout);
              finishErr(loadErr instanceof Error ? loadErr : new Error('Błąd ładowania utworu na TV'));
            });
        });
      });
    });
  }

  private async castToDlna(
    device: NearbyDevice,
    media: CastAudioMedia,
    fileSize: number
  ): Promise<void> {
    if (!device.controlUrl) {
      throw new Error(`Telewizor „${device.name}” nie udostępnia usługi DLNA AVTransport.`);
    }

    // Best-effort reset of previous TV transport state before loading new audio
    try {
      await this.sendDlnaSoap(
        device.controlUrl,
        'urn:schemas-upnp-org:service:AVTransport:1',
        'Stop',
        '<InstanceID>0</InstanceID>'
      );
    } catch {
      // Ignore if TV is already idle
    }

    const durationAttr =
      media.durationMs && media.durationMs > 0
        ? ` duration="${formatDlnaTime(media.durationMs)}"`
        : '';
    const sizeAttr = fileSize > 0 ? ` size="${fileSize}"` : '';

    const fullDidl =
      `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" ` +
      `xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
      `xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">` +
      `<item id="0" parentID="-1" restricted="1">` +
      `<dc:title>${escapeXml(media.title)}</dc:title>` +
      `<dc:creator>${escapeXml(media.artist)}</dc:creator>` +
      `<upnp:artist>${escapeXml(media.artist)}</upnp:artist>` +
      (media.album ? `<upnp:album>${escapeXml(media.album)}</upnp:album>` : '') +
      `<upnp:class>object.item.audioItem.musicTrack</upnp:class>` +
      `<res protocolInfo="http-get:*:audio/mpeg:DLNA.ORG_PN=MP3;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000"${sizeAttr}${durationAttr} bitrate="24000" sampleFrequency="44100" nrAudioChannels="2">${escapeXml(media.url)}</res>` +
      `</item></DIDL-Lite>`;

    const simpleDidl =
      `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" ` +
      `xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
      `xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">` +
      `<item id="0" parentID="-1" restricted="1">` +
      `<dc:title>${escapeXml(media.title)}</dc:title>` +
      `<upnp:class>object.item.audioItem.musicTrack</upnp:class>` +
      `<res protocolInfo="http-get:*:audio/mpeg:*"${sizeAttr}${durationAttr}>${escapeXml(media.url)}</res>` +
      `</item></DIDL-Lite>`;

    const setUri = (metadata: string) =>
      this.sendDlnaSoap(
        device.controlUrl!,
        'urn:schemas-upnp-org:service:AVTransport:1',
        'SetAVTransportURI',
        `<InstanceID>0</InstanceID>` +
          `<CurrentURI>${escapeXml(media.url)}</CurrentURI>` +
          `<CurrentURIMetaData>${escapeXml(metadata)}</CurrentURIMetaData>`
      );

    try {
      await setUri(fullDidl);
    } catch {
      try {
        await setUri(simpleDidl);
      } catch {
        await setUri('');
      }
    }

    await this.sendDlnaSoap(
      device.controlUrl,
      'urn:schemas-upnp-org:service:AVTransport:1',
      'Play',
      '<InstanceID>0</InstanceID><Speed>1</Speed>'
    );

    // Best-effort handoff seek if the track was already mid-song
    if (media.positionMs && media.positionMs > 2500) {
      const targetPos = media.positionMs;
      setTimeout(() => {
        if (this.activeCastDevice?.id === device.id && device.controlUrl) {
          void this.sendDlnaSoap(
            device.controlUrl,
            'urn:schemas-upnp-org:service:AVTransport:1',
            'Seek',
            `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatDlnaTime(targetPos)}</Target>`
          ).catch(() => {
            // Ignore if TV does not support immediate seek
          });
        }
      }, 650);
    }
  }

  private async sendDlnaSoap(
    controlUrl: string,
    serviceType: string,
    action: string,
    bodyXml: string
  ): Promise<void> {
    const envelope =
      `<?xml version="1.0" encoding="utf-8"?>` +
      `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" ` +
      `s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">` +
      `<s:Body><u:${action} xmlns:u="${serviceType}">${bodyXml}</u:${action}></s:Body>` +
      `</s:Envelope>`;

    const response = await fetch(controlUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset="utf-8"',
        SOAPAction: `"${serviceType}#${action}"`,
      },
      body: envelope,
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      throw new Error(`Telewizor DLNA zwrócił błąd HTTP ${response.status} dla akcji ${action}`);
    }
  }

  private async scanSsdpOnce(): Promise<void> {
    const seenLocations = new Set<string>();
    const lanHost = this.getSelfInfo().host;

    await new Promise<void>((resolve) => {
      let socket: dgram.Socket;
      try {
        socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      } catch {
        resolve();
        return;
      }

      const timer = setTimeout(() => {
        try {
          socket.close();
        } catch {
          // Ignore
        }
        resolve();
      }, 3000);

      socket.on('error', () => {
        clearTimeout(timer);
        try {
          socket.close();
        } catch {
          // Ignore
        }
        resolve();
      });

      socket.on('message', (msg) => {
        const text = msg.toString('utf8');
        const locMatch = text.match(/^LOCATION:\s*(.+)$/im);
        if (!locMatch) {
          return;
        }
        const location = locMatch[1].trim();
        if (!location || seenLocations.has(location)) {
          return;
        }
        seenLocations.add(location);
        void this.inspectDlnaLocation(location);
      });

      socket.bind(0, lanHost !== '127.0.0.1' ? lanHost : undefined, () => {
        try {
          if (lanHost && lanHost !== '127.0.0.1') {
            socket.setMulticastInterface(lanHost);
          }
          socket.setMulticastTTL(4);
        } catch {
          // Continue even if OS rejects multicast interface tuning
        }

        for (const st of SSDP_SEARCH_TARGETS) {
          const payload = Buffer.from(
            `M-SEARCH * HTTP/1.1\r\n` +
              `HOST: ${SSDP_ADDRESS}:${SSDP_PORT}\r\n` +
              `MAN: "ssdp:discover"\r\n` +
              `MX: 2\r\n` +
              `ST: ${st}\r\n\r\n`
          );
          try {
            socket.send(payload, 0, payload.length, SSDP_PORT, SSDP_ADDRESS);
          } catch {
            // Ignore send error
          }
        }
      });
    });
  }

  private async inspectDlnaLocation(locationUrl: string): Promise<void> {
    try {
      const response = await fetch(locationUrl, { signal: AbortSignal.timeout(4000) });
      if (!response.ok) {
        return;
      }
      const xml = await response.text();
      const controlUrl = extractServiceControlUrl(xml, 'AVTransport', locationUrl);
      if (!controlUrl) {
        return;
      }

      const renderingControlUrl =
        extractServiceControlUrl(xml, 'RenderingControl', locationUrl) ?? undefined;
      const parsedLoc = new URL(locationUrl);
      const friendlyName =
        extractXmlTag(xml, 'friendlyName') || `Smart TV (${parsedLoc.hostname})`;
      const model =
        extractXmlTag(xml, 'modelName') ||
        extractXmlTag(xml, 'manufacturer') ||
        'Smart TV (DLNA)';
      const udn = extractXmlTag(xml, 'UDN') || `${parsedLoc.hostname}:${parsedLoc.port || 80}`;

      this.upsertDevice({
        id: `dlna:${udn}`,
        name: friendlyName,
        host: parsedLoc.hostname,
        port: Number(parsedLoc.port) || 80,
        kind: 'dlna',
        model,
        controlUrl,
        renderingControlUrl,
        source: 'ssdp',
        lastSeenAt: Date.now(),
      });
    } catch {
      // Ignore unreachable/non-renderer UPnP devices
    }
  }

  private upsertDevice(device: NearbyDevice): void {
    const prev = this.devices.get(device.id);
    this.devices.set(device.id, device);
    if (!prev || prev.name !== device.name || prev.host !== device.host) {
      this.onChanged();
    }
  }
}
