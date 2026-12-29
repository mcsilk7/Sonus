import crypto from 'node:crypto';
import dgram from 'node:dgram';
import http from 'node:http';
import os from 'node:os';
import { Readable } from 'node:stream';
import { Bonjour, type Browser } from 'bonjour-service';
import {
  Client as CastClient,
  DefaultMediaReceiver,
  type CastMediaPlayer,
  type CastPlayerStatus,
} from 'castv2-client';

export type TvDeviceKind = 'chromecast' | 'dlna';

export interface TvCastDevice {
  id: string;
  name: string;
  host: string;
  port: number;
  kind: TvDeviceKind;
  model?: string;
  location?: string;
  controlUrl?: string;
  renderingControlUrl?: string;
  source: 'mdns' | 'ssdp';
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
  authToken?: string | null;
}

export interface CastPlaybackState {
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  playerState: 'IDLE' | 'PLAYING' | 'PAUSED' | 'BUFFERING';
  updatedAt: number;
}

interface RelayEntry {
  token: string;
  audioUrl: string;
  coverUrl: string | null;
  mimeType: string;
  authToken: string | null;
  knownContentLength: number | null;
}

const DEFAULT_DLNA_RELAY_PORT = 47892;
const SSDP_ADDRESS = '239.255.255.250';
const SSDP_PORT = 1900;
const DEVICE_STALE_MS = 120_000;
const SSDP_SEARCH_TARGETS = [
  'urn:schemas-upnp-org:device:MediaRenderer:1',
  'urn:schemas-upnp-org:service:AVTransport:1',
  'ssdp:all',
];

const VIRTUAL_IFACE_PATTERN =
  /^(lo|docker|br-|veth|virbr|vmnet|vboxnet|tailscale|ts\d|wg|tun|tap|utun|zt|cni|flannel|kube)/i;

function isPrivateLanIpv4(ip: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    return false;
  }
  if (ip.startsWith('127.') || ip.startsWith('169.254.')) {
    return false;
  }
  // Exclude Tailscale CGNAT 100.64.0.0/10
  const parts = ip.split('.').map(Number);
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) {
    return false;
  }
  return true;
}

function getPhysicalLanIpv4s(): string[] {
  const nets = os.networkInterfaces();
  const preferred: string[] = [];
  const fallback: string[] = [];

  for (const [ifaceName, addrs] of Object.entries(nets)) {
    if (!addrs || VIRTUAL_IFACE_PATTERN.test(ifaceName)) {
      continue;
    }
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) {
        continue;
      }
      if (!isPrivateLanIpv4(addr.address)) {
        continue;
      }
      if (
        addr.address.startsWith('192.168.') ||
        addr.address.startsWith('10.') ||
        /^(wl|en|eth|wi-fi|ethernet)/i.test(ifaceName)
      ) {
        preferred.push(addr.address);
      } else {
        fallback.push(addr.address);
      }
    }
  }

  return Array.from(new Set([...preferred, ...fallback]));
}

function pickBestLanIpForTarget(targetHost: string): string | null {
  const lanIps = getPhysicalLanIpv4s();
  if (lanIps.length === 0) {
    return null;
  }
  const targetPrefix = targetHost.split('.').slice(0, 3).join('.');
  const sameSubnet = lanIps.find((ip) => ip.startsWith(`${targetPrefix}.`));
  return sameSubnet ?? lanIps[0];
}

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

function parseDlnaTimeMs(raw: string | null): number {
  if (!raw) {
    return 0;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'NOT_IMPLEMENTED' || trimmed === 'END_OF_MEDIA') {
    return 0;
  }
  const parts = trimmed.split(':');
  if (parts.length !== 3) {
    return 0;
  }
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  const s = Number(parts[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) {
    return 0;
  }
  return Math.max(0, Math.round((h * 3600 + m * 60 + s) * 1000));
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

export interface TvCastManagerCallbacks {
  onStatusChanged: () => void;
  onTrackEnded: () => void;
}

/**
 * Discovers and controls TVs & network speakers on the local Wi-Fi network:
 * - Chromecast / Google TV / Android TV via `bonjour-service` (`_googlecast._tcp`) + `castv2-client`
 * - Smart TVs & UPnP MediaRenderers (Samsung, LG, Sony, etc.) via SSDP + DLNA AVTransport/RenderingControl SOAP
 *
 * Uses the signed backend Cast URL (`/api/v1/cast/stream/{castToken}`) directly on Chromecast,
 * and a zero-ffmpeg, zero-disk HTTP streaming relay for DLNA TVs when the backend URL is HTTPS.
 */
export class TvCastManager {
  private readonly callbacks: TvCastManagerCallbacks;

  private bonjour: Bonjour | null = null;
  private castBrowser: Browser | null = null;
  private ssdpTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  private relayServer: http.Server | null = null;
  private relayPort = DEFAULT_DLNA_RELAY_PORT;
  private activeRelay: RelayEntry | null = null;

  private devices = new Map<string, TvCastDevice>();
  private activeDevice: TvCastDevice | null = null;
  private playbackState: CastPlaybackState | null = null;

  private castClient: CastClient | null = null;
  private castPlayer: CastMediaPlayer | null = null;

  /** Monotonic session counter to prevent duplicate track-ended triggers */
  private trackSessionNonce = 0;
  private endedNotifiedForNonce = -1;
  private dlnaSawPlayingForNonce = -1;
  private dlnaLoadTimestampMs = 0;
  private isManuallyStopping = false;

  constructor(callbacks: TvCastManagerCallbacks) {
    this.callbacks = callbacks;
  }

  startDiscovery(): void {
    this.stopDiscovery();

    // 1. Discover Chromecast / Android TV / Google TV via mDNS (`_googlecast._tcp`)
    // Bind on default 0.0.0.0 multicast socket (binding to a unicast IP on Linux drops 224.0.0.251 packets!)
    try {
      this.bonjour = new Bonjour();
      this.castBrowser = this.bonjour.find({ type: 'googlecast', protocol: 'tcp' }, (svc) => {
        const host = pickIpv4(svc.addresses, svc.referer?.address ?? svc.host);
        if (!host) {
          return;
        }
        const port = svc.port || 8009;
        const txt = (svc.txt ?? {}) as Record<string, string>;
        const friendlyName = txt.fn?.trim() || svc.name?.trim() || `Smart TV (${host})`;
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
      setTimeout(() => {
        try {
          this.castBrowser?.update();
        } catch {
          // Ignore
        }
      }, 1500);
    } catch {
      this.bonjour = null;
      this.castBrowser = null;
    }

    // 2. Discover DLNA / UPnP Smart TVs via SSDP multicast across all physical LAN interfaces
    void this.scanSsdpAllInterfaces();
    setTimeout(() => {
      void this.scanSsdpAllInterfaces();
    }, 2500);
    this.ssdpTimer = setInterval(() => {
      this.pruneStaleDevices();
      void this.scanSsdpAllInterfaces();
    }, 25_000);
  }

  refreshDiscovery(): void {
    this.pruneStaleDevices();
    void this.scanSsdpAllInterfaces();
    try {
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
      this.castBrowser?.stop();
      this.bonjour?.destroy();
    } catch {
      // Ignore cleanup errors
    }
    this.castBrowser = null;
    this.bonjour = null;
  }

  getDevices(): TvCastDevice[] {
    return Array.from(this.devices.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  getActiveDevice(): TvCastDevice | null {
    return this.activeDevice ? { ...this.activeDevice } : null;
  }

  getPlaybackState(): CastPlaybackState | null {
    return this.playbackState ? { ...this.playbackState } : null;
  }

  async castMediaToDevice(deviceId: string, media: CastAudioMedia): Promise<TvCastDevice> {
    const target = this.devices.get(deviceId);
    if (!target) {
      throw new Error('Wybrany telewizor nie jest już dostępny w sieci Wi-Fi.');
    }

    if (this.activeDevice && this.activeDevice.id !== target.id) {
      await this.stopCast();
    }

    this.stopStatusPolling();
    this.isManuallyStopping = false;
    this.trackSessionNonce += 1;
    const currentNonce = this.trackSessionNonce;
    this.endedNotifiedForNonce = -1;
    this.dlnaSawPlayingForNonce = -1;
    this.dlnaLoadTimestampMs = Date.now();

    const initialDurationMs = media.durationMs ?? 0;
    const initialPositionMs = media.positionMs ?? 0;
    const prevVolume = this.playbackState?.volume ?? 0.85;

    if (target.kind === 'chromecast') {
      // Chromecast supports HTTPS Cast URLs directly, but still needs LAN relay if backend is on localhost/127.0.0.1 or requires auth
      const { preparedMedia } = await this.prepareCastMediaUrls(target, media, false);
      await this.castToChromecast(target, preparedMedia, currentNonce);
    } else {
      // DLNA TVs often reject HTTPS (TLS 1.3 / Let's Encrypt), cannot reach localhost, and expect exact Content-Length
      const { preparedMedia, contentLength } = await this.prepareCastMediaUrls(target, media, true);
      await this.castToDlna(target, preparedMedia, contentLength);
    }

    this.activeDevice = target;
    this.playbackState = {
      isPlaying: true,
      positionMs: initialPositionMs,
      durationMs: initialDurationMs,
      volume: prevVolume,
      playerState: 'PLAYING',
      updatedAt: Date.now(),
    };

    this.startStatusPolling(target, currentNonce);
    this.callbacks.onStatusChanged();
    return target;
  }

  async pauseCast(): Promise<void> {
    const target = this.activeDevice;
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
    if (this.playbackState) {
      this.playbackState = {
        ...this.playbackState,
        isPlaying: false,
        playerState: 'PAUSED',
        updatedAt: Date.now(),
      };
      this.callbacks.onStatusChanged();
    }
  }

  async resumeCast(): Promise<void> {
    const target = this.activeDevice;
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
    if (this.playbackState) {
      this.playbackState = {
        ...this.playbackState,
        isPlaying: true,
        playerState: 'PLAYING',
        updatedAt: Date.now(),
      };
      this.callbacks.onStatusChanged();
    }
  }

  async seekCast(positionMs: number): Promise<void> {
    const target = this.activeDevice;
    if (!target) {
      return;
    }
    const clampedMs = Math.max(0, Math.round(positionMs));
    if (target.kind === 'chromecast' && this.castPlayer) {
      await new Promise<void>((resolve) => {
        this.castPlayer?.seek(clampedMs / 1000, () => resolve());
      });
    } else if (target.kind === 'dlna' && target.controlUrl) {
      await this.sendDlnaSoap(
        target.controlUrl,
        'urn:schemas-upnp-org:service:AVTransport:1',
        'Seek',
        `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatDlnaTime(clampedMs)}</Target>`
      );
    }
    if (this.playbackState) {
      this.playbackState = {
        ...this.playbackState,
        positionMs: clampedMs,
        updatedAt: Date.now(),
      };
      this.callbacks.onStatusChanged();
    }
  }

  async setCastVolume(volume: number): Promise<void> {
    const clamped = Math.min(1, Math.max(0, volume));
    const target = this.activeDevice;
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
    if (this.playbackState) {
      this.playbackState = {
        ...this.playbackState,
        volume: clamped,
        updatedAt: Date.now(),
      };
      this.callbacks.onStatusChanged();
    }
  }

  async stopCast(): Promise<void> {
    this.isManuallyStopping = true;
    this.stopStatusPolling();
    const target = this.activeDevice;
    this.activeDevice = null;
    this.playbackState = null;
    this.activeRelay = null;

    if (target?.kind === 'chromecast') {
      try {
        this.castPlayer?.removeAllListeners?.('status');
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
        // Ignore if TV already disconnected
      }
    }

    this.callbacks.onStatusChanged();
  }

  dispose(): void {
    this.stopDiscovery();
    this.stopStatusPolling();
    void this.stopCast();
    if (this.relayServer) {
      try {
        this.relayServer.close();
      } catch {
        // Ignore
      }
      this.relayServer = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Chromecast (castv2-client + DefaultMediaReceiver)
  // ---------------------------------------------------------------------------

  private attachChromecastListeners(player: CastMediaPlayer, sessionNonce: number): void {
    player.removeAllListeners?.('status');
    player.on('status', (status: CastPlayerStatus) => {
      if (this.trackSessionNonce !== sessionNonce || !this.activeDevice) {
        return;
      }
      this.applyChromecastStatus(status, sessionNonce);
    });
  }

  private applyChromecastStatus(status: CastPlayerStatus | undefined, sessionNonce: number): void {
    if (!status || this.trackSessionNonce !== sessionNonce || this.isManuallyStopping) {
      return;
    }

    const playerState = status.playerState ?? this.playbackState?.playerState ?? 'IDLE';
    const positionMs =
      typeof status.currentTime === 'number' && Number.isFinite(status.currentTime)
        ? Math.max(0, Math.round(status.currentTime * 1000))
        : (this.playbackState?.positionMs ?? 0);
    const durationMs =
      typeof status.media?.duration === 'number' && status.media.duration > 0
        ? Math.round(status.media.duration * 1000)
        : (this.playbackState?.durationMs ?? 0);
    const volume =
      typeof status.volume?.level === 'number'
        ? status.volume.muted
          ? 0
          : status.volume.level
        : (this.playbackState?.volume ?? 0.85);

    this.playbackState = {
      isPlaying: playerState === 'PLAYING' || playerState === 'BUFFERING',
      positionMs,
      durationMs,
      volume,
      playerState,
      updatedAt: Date.now(),
    };
    this.callbacks.onStatusChanged();

    if (
      playerState === 'IDLE' &&
      status.idleReason === 'FINISHED' &&
      this.endedNotifiedForNonce !== sessionNonce
    ) {
      this.endedNotifiedForNonce = sessionNonce;
      this.callbacks.onTrackEnded();
    }
  }

  private async castToChromecast(
    device: TvCastDevice,
    media: CastAudioMedia,
    sessionNonce: number
  ): Promise<void> {
    const loadOnPlayer = (player: CastMediaPlayer): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        this.attachChromecastListeners(player, sessionNonce);
        player.load(
          {
            contentId: media.url,
            contentType: media.mimeType || 'audio/mpeg',
            streamType: 'BUFFERED',
            duration: media.durationMs && media.durationMs > 0 ? media.durationMs / 1000 : undefined,
            metadata: {
              type: 0,
              metadataType: 3, // MusicTrackMediaMetadata (audio-only cover + title + artist)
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
          (err, status) => {
            if (err) {
              reject(err);
            } else {
              if (status) {
                this.applyChromecastStatus(status, sessionNonce);
              }
              resolve();
            }
          }
        );
      });

    // Reuse active Chromecast session when switching tracks on the same TV
    if (this.activeDevice?.id === device.id && this.castPlayer && this.castClient) {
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
            finishErr(
              launchErr ?? new Error('Nie udało się uruchomić DefaultMediaReceiver na TV')
            );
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
              finishErr(
                loadErr instanceof Error ? loadErr : new Error('Błąd ładowania utworu na TV')
              );
            });
        });
      });
    });
  }

  // ---------------------------------------------------------------------------
  // DLNA / UPnP (AVTransport + RenderingControl + Lightweight HTTPS->HTTP Relay)
  // ---------------------------------------------------------------------------

  private isLoopbackUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      const h = parsed.hostname.toLowerCase();
      return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0';
    } catch {
      return false;
    }
  }

  private async probeUpstreamAudio(
    url: string,
    authToken: string | null
  ): Promise<{ contentLength: number | null; contentType: string | null }> {
    const headers: Record<string, string> = {};
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    // 1. Pre-warm & inspect via HEAD (also ensures backend MP3 transcoding finishes before TV connects)
    try {
      const headRes = await fetch(url, {
        method: 'HEAD',
        headers,
        signal: AbortSignal.timeout(45_000),
      });
      if (headRes.ok) {
        const lenRaw = headRes.headers.get('content-length');
        const parsedLen = lenRaw && /^\d+$/.test(lenRaw) ? Number(lenRaw) : null;
        return {
          contentLength: parsedLen && parsedLen > 0 ? parsedLen : null,
          contentType: headRes.headers.get('content-type'),
        };
      }
    } catch {
      // Fall through to 1-byte Range probe
    }

    // 2. Fallback: GET Range: bytes=0-0 (works even on servers that disallow HEAD)
    try {
      const rangeRes = await fetch(url, {
        method: 'GET',
        headers: { ...headers, Range: 'bytes=0-0' },
        signal: AbortSignal.timeout(45_000),
      });
      await rangeRes.body?.cancel().catch(() => {});
      if (rangeRes.ok) {
        const cr = rangeRes.headers.get('content-range') || '';
        const crMatch = /\/(\d+)$/.exec(cr);
        const lenRaw = crMatch?.[1] ?? rangeRes.headers.get('content-length');
        const parsedLen = lenRaw && /^\d+$/.test(lenRaw) ? Number(lenRaw) : null;
        return {
          contentLength: parsedLen && parsedLen > 0 ? parsedLen : null,
          contentType: rangeRes.headers.get('content-type'),
        };
      }
      throw new Error(`Strumień audio zwrócił HTTP ${rangeRes.status}`);
    } catch (err) {
      throw new Error(
        err instanceof Error
          ? `Nie udało się przygotować strumienia audio dla TV: ${err.message}`
          : 'Nie udało się przygotować strumienia audio dla TV'
      );
    }
  }

  private async prepareCastMediaUrls(
    target: TvCastDevice,
    media: CastAudioMedia,
    forDlna: boolean
  ): Promise<{ preparedMedia: CastAudioMedia; contentLength: number | null }> {
    const authToken = media.authToken ?? null;
    const probed = forDlna
      ? await this.probeUpstreamAudio(media.url, authToken)
      : { contentLength: null, contentType: media.mimeType ?? null };

    const needsAudioRelay =
      Boolean(authToken) ||
      this.isLoopbackUrl(media.url) ||
      (forDlna && media.url.toLowerCase().startsWith('https://'));
    const needsCoverRelay = Boolean(
      media.coverUrl &&
        (this.isLoopbackUrl(media.coverUrl) ||
          (forDlna && media.coverUrl.toLowerCase().startsWith('https://')))
    );

    if (!needsAudioRelay && !needsCoverRelay) {
      this.activeRelay = null;
      return { preparedMedia: media, contentLength: probed.contentLength };
    }

    const lanIp = pickBestLanIpForTarget(target.host);
    if (!lanIp) {
      return { preparedMedia: media, contentLength: probed.contentLength };
    }

    await this.ensureRelayServer();
    const token = crypto.randomBytes(12).toString('hex');
    this.activeRelay = {
      token,
      audioUrl: media.url,
      coverUrl: media.coverUrl ?? null,
      mimeType: probed.contentType || media.mimeType || 'audio/mpeg',
      authToken,
      knownContentLength: probed.contentLength,
    };

    const base = `http://${lanIp}:${this.relayPort}`;
    return {
      preparedMedia: {
        ...media,
        url: needsAudioRelay ? `${base}/cast/${token}.mp3` : media.url,
        coverUrl:
          needsCoverRelay && media.coverUrl ? `${base}/cover/${token}.jpg` : media.coverUrl,
        mimeType: 'audio/mpeg',
      },
      contentLength: probed.contentLength,
    };
  }

  private async ensureRelayServer(): Promise<void> {
    if (this.relayServer) {
      return;
    }

    const bind = (port: number): Promise<http.Server> =>
      new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          void this.handleRelayRequest(req, res);
        });
        srv.once('error', reject);
        srv.listen(port, '0.0.0.0', () => {
          srv.removeListener('error', reject);
          resolve(srv);
        });
      });

    let srv: http.Server;
    try {
      srv = await bind(DEFAULT_DLNA_RELAY_PORT);
    } catch {
      srv = await bind(0);
    }

    const addr = srv.address();
    this.relayPort =
      typeof addr === 'object' && addr !== null ? addr.port : DEFAULT_DLNA_RELAY_PORT;
    this.relayServer = srv;
  }

  private async handleRelayRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const relay = this.activeRelay;
    const reqUrl = req.url ?? '';
    if (!relay || !reqUrl.includes(relay.token)) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const isCover = reqUrl.startsWith('/cover/');
    const upstreamUrl = isCover ? relay.coverUrl : relay.audioUrl;
    if (!upstreamUrl) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const forwardHeaders: Record<string, string> = {};
    if (!isCover && relay.authToken) {
      forwardHeaders.Authorization = `Bearer ${relay.authToken}`;
    }
    if (!isCover && typeof req.headers.range === 'string') {
      forwardHeaders.Range = req.headers.range;
    }

    // Fast path for DLNA HEAD probes when exact Content-Length is already known
    if (!isCover && req.method === 'HEAD' && relay.knownContentLength) {
      res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(relay.knownContentLength),
        'Accept-Ranges': 'bytes',
        'transferMode.dlna.org': 'Streaming',
        'contentFeatures.dlna.org':
          'DLNA.ORG_PN=MP3;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000',
      });
      res.end();
      return;
    }

    try {
      const upstream = await fetch(upstreamUrl, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: forwardHeaders,
        signal: controller.signal,
      });

      const outHeaders: Record<string, string> = {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': isCover
          ? upstream.headers.get('content-type') || 'image/jpeg'
          : 'audio/mpeg',
      };

      const contentLength =
        upstream.headers.get('content-length') ||
        (!isCover && !req.headers.range && relay.knownContentLength
          ? String(relay.knownContentLength)
          : null);
      if (contentLength) {
        outHeaders['Content-Length'] = contentLength;
      }
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) {
        outHeaders['Content-Range'] = contentRange;
      }

      if (!isCover) {
        outHeaders['Accept-Ranges'] = 'bytes';
        outHeaders['transferMode.dlna.org'] = 'Streaming';
        outHeaders['contentFeatures.dlna.org'] =
          'DLNA.ORG_PN=MP3;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000';
      }

      res.writeHead(upstream.status, outHeaders);

      if (req.method === 'HEAD' || !upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(
        upstream.body as Parameters<typeof Readable.fromWeb>[0]
      );
      nodeStream.on('error', () => {
        if (!res.writableEnded) {
          res.end();
        }
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.writeHead(502);
      }
      if (!res.writableEnded) {
        res.end();
      }
    }
  }

  private async castToDlna(
    device: TvCastDevice,
    media: CastAudioMedia,
    contentLength: number | null
  ): Promise<void> {
    if (!device.controlUrl) {
      throw new Error(`Telewizor „${device.name}” nie udostępnia usługi DLNA AVTransport.`);
    }

    // Best-effort reset of previous TV transport state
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
    const sizeAttr = contentLength && contentLength > 0 ? ` size="${contentLength}"` : '';
    const coverTag = media.coverUrl
      ? `<upnp:albumArtURI>${escapeXml(media.coverUrl)}</upnp:albumArtURI>`
      : '';

    const fullDidl =
      `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" ` +
      `xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
      `xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">` +
      `<item id="0" parentID="-1" restricted="1">` +
      `<dc:title>${escapeXml(media.title)}</dc:title>` +
      `<dc:creator>${escapeXml(media.artist)}</dc:creator>` +
      `<upnp:artist>${escapeXml(media.artist)}</upnp:artist>` +
      (media.album ? `<upnp:album>${escapeXml(media.album)}</upnp:album>` : '') +
      coverTag +
      `<upnp:class>object.item.audioItem.musicTrack</upnp:class>` +
      `<res protocolInfo="http-get:*:audio/mpeg:DLNA.ORG_PN=MP3;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000"${sizeAttr}${durationAttr} bitrate="24000" sampleFrequency="44100" nrAudioChannels="2">${escapeXml(media.url)}</res>` +
      `</item></DIDL-Lite>`;

    // Fallback without albumArtURI (Samsung Tizen rejects WebP/unresolvable albumArtURI with HTTP 500)
    const cleanAudioDidl =
      `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" ` +
      `xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
      `xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">` +
      `<item id="0" parentID="-1" restricted="1">` +
      `<dc:title>${escapeXml(media.title)}</dc:title>` +
      `<upnp:artist>${escapeXml(media.artist)}</upnp:artist>` +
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

    let lastErr: unknown = null;
    for (const candidate of [fullDidl, cleanAudioDidl, '']) {
      try {
        await setUri(candidate);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (lastErr) {
      throw lastErr;
    }

    await this.sendDlnaSoap(
      device.controlUrl,
      'urn:schemas-upnp-org:service:AVTransport:1',
      'Play',
      '<InstanceID>0</InstanceID><Speed>1</Speed>'
    );

    // Best-effort handoff seek when switching mid-track
    if (media.positionMs && media.positionMs > 2500) {
      const targetPos = media.positionMs;
      setTimeout(() => {
        if (this.activeDevice?.id === device.id && device.controlUrl) {
          void this.sendDlnaSoap(
            device.controlUrl,
            'urn:schemas-upnp-org:service:AVTransport:1',
            'Seek',
            `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatDlnaTime(targetPos)}</Target>`
          ).catch(() => {
            // Ignore if TV does not allow immediate seek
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
  ): Promise<string> {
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
      const faultXml = await response.text().catch(() => '');
      const errorCode = extractXmlTag(faultXml, 'errorCode');
      const errorDesc = extractXmlTag(faultXml, 'errorDescription');
      const detail =
        errorCode || errorDesc
          ? ` (UPnP ${errorCode ?? '?'}: ${errorDesc ?? 'błąd'})`
          : '';
      throw new Error(
        `Telewizor DLNA zwrócił błąd HTTP ${response.status} dla akcji ${action}${detail}`
      );
    }
    return response.text();
  }

  // ---------------------------------------------------------------------------
  // Live Status Polling & Track-End Detection (Chromecast + DLNA)
  // ---------------------------------------------------------------------------

  private startStatusPolling(target: TvCastDevice, sessionNonce: number): void {
    this.stopStatusPolling();

    this.pollTimer = setInterval(() => {
      if (
        this.trackSessionNonce !== sessionNonce ||
        !this.activeDevice ||
        this.activeDevice.id !== target.id ||
        this.isManuallyStopping
      ) {
        return;
      }

      if (target.kind === 'chromecast') {
        this.pollChromecastStatus(sessionNonce);
      } else {
        void this.pollDlnaStatus(target, sessionNonce);
      }
    }, 1000);
  }

  private stopStatusPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private pollChromecastStatus(sessionNonce: number): void {
    if (!this.castPlayer) {
      return;
    }
    this.castPlayer.getStatus((err, status) => {
      if (!err && status) {
        this.applyChromecastStatus(status, sessionNonce);
      }
    });
  }

  private async pollDlnaStatus(device: TvCastDevice, sessionNonce: number): Promise<void> {
    if (!device.controlUrl) {
      return;
    }
    try {
      const [transportXml, posXml] = await Promise.all([
        this.sendDlnaSoap(
          device.controlUrl,
          'urn:schemas-upnp-org:service:AVTransport:1',
          'GetTransportInfo',
          '<InstanceID>0</InstanceID>'
        ),
        this.sendDlnaSoap(
          device.controlUrl,
          'urn:schemas-upnp-org:service:AVTransport:1',
          'GetPositionInfo',
          '<InstanceID>0</InstanceID>'
        ),
      ]);

      if (
        this.trackSessionNonce !== sessionNonce ||
        !this.activeDevice ||
        this.isManuallyStopping
      ) {
        return;
      }

      const transportState = (
        extractXmlTag(transportXml, 'CurrentTransportState') || ''
      ).toUpperCase();
      const relTimeMs = parseDlnaTimeMs(extractXmlTag(posXml, 'RelTime'));
      const trackDurMs =
        parseDlnaTimeMs(extractXmlTag(posXml, 'TrackDuration')) ||
        this.playbackState?.durationMs ||
        0;

      if (transportState === 'PLAYING') {
        this.dlnaSawPlayingForNonce = sessionNonce;
      }

      const mappedState: CastPlaybackState['playerState'] =
        transportState === 'PLAYING'
          ? 'PLAYING'
          : transportState === 'PAUSED_PLAYBACK'
            ? 'PAUSED'
            : transportState === 'TRANSITIONING'
              ? 'BUFFERING'
              : 'IDLE';

      this.playbackState = {
        isPlaying: mappedState === 'PLAYING' || mappedState === 'BUFFERING',
        positionMs: relTimeMs,
        durationMs: trackDurMs,
        volume: this.playbackState?.volume ?? 0.85,
        playerState: mappedState,
        updatedAt: Date.now(),
      };
      this.callbacks.onStatusChanged();

      // Detect natural end-of-track on DLNA renderer
      const elapsedSinceLoadMs = Date.now() - this.dlnaLoadTimestampMs;
      const reachedTrackEnd =
        trackDurMs > 4000 &&
        relTimeMs > 0 &&
        trackDurMs - relTimeMs <= 1200 &&
        this.dlnaSawPlayingForNonce === sessionNonce;
      const transitionedToStopped =
        (transportState === 'STOPPED' || transportState === 'NO_MEDIA_PRESENT') &&
        this.dlnaSawPlayingForNonce === sessionNonce &&
        elapsedSinceLoadMs > 3000;

      if (
        (transitionedToStopped || reachedTrackEnd) &&
        this.endedNotifiedForNonce !== sessionNonce
      ) {
        this.endedNotifiedForNonce = sessionNonce;
        this.callbacks.onTrackEnded();
      }
    } catch {
      // Transient SOAP poll failure — keep current state and retry on next tick
    }
  }

  // ---------------------------------------------------------------------------
  // SSDP Discovery across all physical LAN IPv4 interfaces
  // ---------------------------------------------------------------------------

  private async scanSsdpAllInterfaces(): Promise<void> {
    const lanIps = getPhysicalLanIpv4s();
    const bindTargets: Array<string | undefined> = lanIps.length > 0 ? lanIps : [undefined];
    await Promise.all(bindTargets.map((ip) => this.scanSsdpOnInterface(ip)));
  }

  private async scanSsdpOnInterface(lanHost: string | undefined): Promise<void> {
    const seenLocations = new Set<string>();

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

      // Bind to 0.0.0.0 so Linux receives unicast & multicast SSDP replies reliably,
      // while routing outbound M-SEARCH packets via the physical LAN interface.
      socket.bind(0, '0.0.0.0', () => {
        try {
          socket.setMulticastTTL(4);
          if (lanHost) {
            socket.setMulticastInterface(lanHost);
          }
        } catch {
          // Continue even if OS rejects multicast tuning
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
        location: locationUrl,
        controlUrl,
        renderingControlUrl,
        source: 'ssdp',
        lastSeenAt: Date.now(),
      });
    } catch {
      // Ignore unreachable or non-MediaRenderer UPnP devices
    }
  }

  private upsertDevice(device: TvCastDevice): void {
    const prev = this.devices.get(device.id);
    this.devices.set(device.id, device);
    if (!prev || prev.name !== device.name || prev.host !== device.host) {
      this.callbacks.onStatusChanged();
    }
  }

  private pruneStaleDevices(): void {
    const now = Date.now();
    let changed = false;
    for (const [id, dev] of this.devices.entries()) {
      if (this.activeDevice?.id === id) {
        continue;
      }
      if (now - dev.lastSeenAt > DEVICE_STALE_MS) {
        this.devices.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.callbacks.onStatusChanged();
    }
  }
}
