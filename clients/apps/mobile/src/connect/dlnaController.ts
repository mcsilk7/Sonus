import { NativeModules } from 'react-native';
import type { ConnectDevice } from '@sonus/shared';
import type { MobileCastMediaPayload, MobileTvPlaybackUpdate } from './googleCastBridge';

interface SonusDlnaNativeModule {
  discoverSsdp(timeoutMs: number): Promise<string[]>;
  startAudioRelay(
    audioUrl: string,
    coverUrl: string | null,
    authToken: string | null,
    knownContentLength: number
  ): Promise<{ audioUrl: string; coverUrl: string | null }>;
  stopAudioRelay(): Promise<boolean>;
}

interface InternalDlnaDevice {
  device: ConnectDevice;
  controlUrl: string;
  renderingControlUrl?: string;
}

export interface DlnaControllerCallbacks {
  onDevicesUpdated: (devices: ConnectDevice[]) => void;
  onPlaybackUpdate: (update: MobileTvPlaybackUpdate) => void;
  onTrackEnded: () => void;
}

function getNativeDlna(): SonusDlnaNativeModule | null {
  const mod = NativeModules?.SonusDlna as SonusDlnaNativeModule | undefined;
  return mod && typeof mod.discoverSsdp === 'function' ? mod : null;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractXmlTag(xml: string, tagName: string): string | null {
  const regex = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = xml.match(regex);
  return match ? match[1].trim() : null;
}

function resolveRelativeUrl(baseUrl: string, target: string): string {
  if (/^https?:\/\//i.test(target)) {
    return target;
  }
  const match = baseUrl.match(/^(https?:\/\/[^/]+)/i);
  const origin = match ? match[1] : baseUrl;
  const normalizedPath = target.startsWith('/') ? target : `/${target}`;
  return `${origin}${normalizedPath}`;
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
        return resolveRelativeUrl(baseUrl, ctrl);
      }
    }
  }
  return null;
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

function parseLocationHostPort(locationUrl: string): { host: string; port: number } {
  const match = locationUrl.match(/^https?:\/\/([^/:?#]+)(?::(\d+))?/i);
  return {
    host: match?.[1] ?? '0.0.0.0',
    port: match?.[2] ? Number(match[2]) : 80,
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Discovers and controls DLNA / UPnP MediaRenderer TVs (Samsung, LG, Sony, etc.) from React Native:
 * - SSDP discovery via native `SonusDlna.discoverSsdp`
 * - Zero-disk local HTTP relay via `SonusDlna.startAudioRelay` when `castUrl` is HTTPS or authenticated
 * - SOAP AVTransport (`SetAVTransportURI` with DIDL-Lite, `Play`, `Pause`, `Seek`, `Stop`) & RenderingControl (`SetVolume`)
 * - 1-second status polling (`GetTransportInfo` + `GetPositionInfo`) for live seekbar & auto-next queue playback
 */
export class MobileDlnaController {
  private callbacks: DlnaControllerCallbacks | null = null;
  private devices = new Map<string, InternalDlnaDevice>();
  private activeDevice: InternalDlnaDevice | null = null;
  private discoveryTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  private trackSessionNonce = 0;
  private endedNotifiedForNonce = -1;
  private sawPlayingForNonce = -1;
  private loadTimestampMs = 0;
  private isManuallyStopping = false;
  private currentVolume = 0.85;
  private currentDurationMs = 0;

  isAvailable(): boolean {
    return getNativeDlna() !== null;
  }

  start(callbacks: DlnaControllerCallbacks): void {
    this.stopDiscovery();
    this.callbacks = callbacks;
    void this.scanOnce();
    this.discoveryTimer = setInterval(() => {
      void this.scanOnce();
    }, 30_000);
  }

  async scanOnce(): Promise<void> {
    const native = getNativeDlna();
    if (!native) {
      return;
    }
    try {
      const locations = await native.discoverSsdp(2600);
      if (!Array.isArray(locations) || locations.length === 0) {
        return;
      }
      await Promise.all(locations.map((loc) => this.inspectLocation(loc)));
    } catch {
      // Non-fatal if phone is on cellular or Wi-Fi multicast is restricted
    }
  }

  stopDiscovery(): void {
    if (this.discoveryTimer) {
      clearInterval(this.discoveryTimer);
      this.discoveryTimer = null;
    }
  }

  getDevices(): ConnectDevice[] {
    return Array.from(this.devices.values())
      .map((entry) => entry.device)
      .sort((a, b) => a.deviceName.localeCompare(b.deviceName));
  }

  async castToDevice(deviceId: string, media: MobileCastMediaPayload): Promise<void> {
    const entry = this.devices.get(deviceId);
    if (!entry) {
      throw new Error('Wybrany telewizor DLNA nie jest już dostępny w sieci Wi-Fi.');
    }

    if (this.activeDevice && this.activeDevice.device.deviceId !== deviceId) {
      await this.stop();
    }

    this.stopPolling();
    this.isManuallyStopping = false;
    this.trackSessionNonce += 1;
    const sessionNonce = this.trackSessionNonce;
    this.endedNotifiedForNonce = -1;
    this.sawPlayingForNonce = -1;
    this.loadTimestampMs = Date.now();
    this.currentDurationMs = media.durationMs ?? 0;

    // 1. Pre-warm & inspect upstream audio to obtain exact Content-Length for Samsung/LG DLNA
    const contentLength = await this.probeContentLength(media.url, media.authToken ?? null);

    // 2. If backend URL is HTTPS (e.g. Tailscale Funnel) or requires authToken, expose via local phone HTTP relay
    let playbackUrl = media.url;
    let coverUrl = media.coverUrl ?? null;
    const needsRelay =
      Boolean(media.authToken) || media.url.toLowerCase().startsWith('https://');
    const native = getNativeDlna();

    if (needsRelay && native) {
      const relay = await native.startAudioRelay(
        media.url,
        coverUrl,
        media.authToken ?? null,
        contentLength ?? 0
      );
      playbackUrl = relay.audioUrl;
      coverUrl = relay.coverUrl ?? null;
    }

    // 3. Reset previous TV transport state
    try {
      await this.sendSoap(
        entry.controlUrl,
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
    const coverTag = coverUrl
      ? `<upnp:albumArtURI>${escapeXml(coverUrl)}</upnp:albumArtURI>`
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
      `<res protocolInfo="http-get:*:audio/mpeg:DLNA.ORG_PN=MP3;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000"${sizeAttr}${durationAttr} bitrate="24000" sampleFrequency="44100" nrAudioChannels="2">${escapeXml(playbackUrl)}</res>` +
      `</item></DIDL-Lite>`;

    const cleanAudioDidl =
      `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" ` +
      `xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
      `xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">` +
      `<item id="0" parentID="-1" restricted="1">` +
      `<dc:title>${escapeXml(media.title)}</dc:title>` +
      `<upnp:artist>${escapeXml(media.artist)}</upnp:artist>` +
      `<upnp:class>object.item.audioItem.musicTrack</upnp:class>` +
      `<res protocolInfo="http-get:*:audio/mpeg:*"${sizeAttr}${durationAttr}>${escapeXml(playbackUrl)}</res>` +
      `</item></DIDL-Lite>`;

    const setUri = (metadata: string) =>
      this.sendSoap(
        entry.controlUrl,
        'urn:schemas-upnp-org:service:AVTransport:1',
        'SetAVTransportURI',
        `<InstanceID>0</InstanceID>` +
          `<CurrentURI>${escapeXml(playbackUrl)}</CurrentURI>` +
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

    await this.sendSoap(
      entry.controlUrl,
      'urn:schemas-upnp-org:service:AVTransport:1',
      'Play',
      '<InstanceID>0</InstanceID><Speed>1</Speed>'
    );

    this.activeDevice = entry;

    if (media.positionMs && media.positionMs > 2500) {
      const targetPos = media.positionMs;
      setTimeout(() => {
        if (this.activeDevice?.device.deviceId === deviceId) {
          void this.seek(targetPos).catch(() => {});
        }
      }, 650);
    }

    this.callbacks?.onPlaybackUpdate({
      isPlaying: true,
      positionMs: media.positionMs ?? 0,
      durationMs: this.currentDurationMs,
      volume: this.currentVolume,
    });

    this.startPolling(entry, sessionNonce);
  }

  async pause(): Promise<void> {
    const entry = this.activeDevice;
    if (!entry) {
      return;
    }
    await this.sendSoap(
      entry.controlUrl,
      'urn:schemas-upnp-org:service:AVTransport:1',
      'Pause',
      '<InstanceID>0</InstanceID>'
    );
  }

  async resume(): Promise<void> {
    const entry = this.activeDevice;
    if (!entry) {
      return;
    }
    await this.sendSoap(
      entry.controlUrl,
      'urn:schemas-upnp-org:service:AVTransport:1',
      'Play',
      '<InstanceID>0</InstanceID><Speed>1</Speed>'
    );
  }

  async seek(positionMs: number): Promise<void> {
    const entry = this.activeDevice;
    if (!entry) {
      return;
    }
    await this.sendSoap(
      entry.controlUrl,
      'urn:schemas-upnp-org:service:AVTransport:1',
      'Seek',
      `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatDlnaTime(positionMs)}</Target>`
    );
  }

  async setVolume(volume: number): Promise<void> {
    const clamped = Math.max(0, Math.min(1, volume));
    this.currentVolume = clamped;
    const entry = this.activeDevice;
    if (!entry?.renderingControlUrl) {
      return;
    }
    await this.sendSoap(
      entry.renderingControlUrl,
      'urn:schemas-upnp-org:service:RenderingControl:1',
      'SetVolume',
      `<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>${Math.round(clamped * 100)}</DesiredVolume>`
    );
  }

  async stop(): Promise<void> {
    this.isManuallyStopping = true;
    this.stopPolling();
    const entry = this.activeDevice;
    this.activeDevice = null;

    if (entry) {
      try {
        await this.sendSoap(
          entry.controlUrl,
          'urn:schemas-upnp-org:service:AVTransport:1',
          'Stop',
          '<InstanceID>0</InstanceID>'
        );
      } catch {
        // Ignore if TV already stopped
      }
    }

    await getNativeDlna()?.stopAudioRelay().catch(() => {});
  }

  dispose(): void {
    this.stopDiscovery();
    void this.stop();
    this.callbacks = null;
  }

  private startPolling(entry: InternalDlnaDevice, sessionNonce: number): void {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      if (
        this.trackSessionNonce !== sessionNonce ||
        this.activeDevice?.device.deviceId !== entry.device.deviceId ||
        this.isManuallyStopping
      ) {
        return;
      }
      void this.pollStatus(entry, sessionNonce);
    }, 1000);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async pollStatus(entry: InternalDlnaDevice, sessionNonce: number): Promise<void> {
    try {
      const [transportXml, posXml] = await Promise.all([
        this.sendSoap(
          entry.controlUrl,
          'urn:schemas-upnp-org:service:AVTransport:1',
          'GetTransportInfo',
          '<InstanceID>0</InstanceID>'
        ),
        this.sendSoap(
          entry.controlUrl,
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
        parseDlnaTimeMs(extractXmlTag(posXml, 'TrackDuration')) || this.currentDurationMs;

      if (transportState === 'PLAYING') {
        this.sawPlayingForNonce = sessionNonce;
      }

      const isPlaying = transportState === 'PLAYING' || transportState === 'TRANSITIONING';
      this.callbacks?.onPlaybackUpdate({
        isPlaying,
        positionMs: relTimeMs,
        durationMs: trackDurMs,
        volume: this.currentVolume,
      });

      const elapsedMs = Date.now() - this.loadTimestampMs;
      const reachedEnd =
        trackDurMs > 4000 &&
        relTimeMs > 0 &&
        trackDurMs - relTimeMs <= 1200 &&
        this.sawPlayingForNonce === sessionNonce;
      const transitionedToStopped =
        (transportState === 'STOPPED' || transportState === 'NO_MEDIA_PRESENT') &&
        this.sawPlayingForNonce === sessionNonce &&
        elapsedMs > 3000;

      if ((reachedEnd || transitionedToStopped) && this.endedNotifiedForNonce !== sessionNonce) {
        this.endedNotifiedForNonce = sessionNonce;
        this.callbacks?.onTrackEnded();
      }
    } catch {
      // Transient SOAP poll failure — retry on next tick
    }
  }

  private async probeContentLength(
    url: string,
    authToken: string | null
  ): Promise<number | null> {
    const headers: Record<string, string> = {};
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    try {
      const headRes = await fetchWithTimeout(url, { method: 'HEAD', headers }, 45_000);
      if (headRes.ok) {
        const lenRaw = headRes.headers.get('content-length');
        if (lenRaw && /^\d+$/.test(lenRaw) && Number(lenRaw) > 0) {
          return Number(lenRaw);
        }
      }
    } catch {
      // Fall through to 1-byte Range probe
    }

    try {
      const rangeRes = await fetchWithTimeout(
        url,
        { method: 'GET', headers: { ...headers, Range: 'bytes=0-0' } },
        45_000
      );
      if (rangeRes.ok) {
        const cr = rangeRes.headers.get('content-range') || '';
        const crMatch = /\/(\d+)$/.exec(cr);
        const lenRaw = crMatch?.[1] ?? rangeRes.headers.get('content-length');
        if (lenRaw && /^\d+$/.test(lenRaw) && Number(lenRaw) > 0) {
          return Number(lenRaw);
        }
      }
    } catch {
      // Continue even if Content-Length couldn't be determined
    }

    return null;
  }

  private async inspectLocation(locationUrl: string): Promise<void> {
    try {
      const res = await fetchWithTimeout(locationUrl, { method: 'GET' }, 4000);
      if (!res.ok) {
        return;
      }
      const xml = await res.text();
      const controlUrl = extractServiceControlUrl(xml, 'AVTransport', locationUrl);
      if (!controlUrl) {
        return;
      }
      const renderingControlUrl =
        extractServiceControlUrl(xml, 'RenderingControl', locationUrl) ?? undefined;

      const { host, port } = parseLocationHostPort(locationUrl);
      const friendlyName = extractXmlTag(xml, 'friendlyName') || `Smart TV (${host})`;
      const model =
        extractXmlTag(xml, 'modelName') ||
        extractXmlTag(xml, 'manufacturer') ||
        'Smart TV (DLNA)';
      const udn = extractXmlTag(xml, 'UDN') || `${host}:${port}`;
      const deviceId = `dlna:${udn}`;

      const device: ConnectDevice = {
        deviceId,
        deviceName: friendlyName,
        type: 'DLNA',
        platform: 'dlna',
        isOnline: true,
        isActive: false,
        lastSeenAt: Date.now(),
        host,
        port,
        model,
        location: locationUrl,
      };

      const prev = this.devices.get(deviceId);
      this.devices.set(deviceId, { device, controlUrl, renderingControlUrl });
      if (!prev || prev.device.deviceName !== device.deviceName) {
        this.callbacks?.onDevicesUpdated(this.getDevices());
      }
    } catch {
      // Ignore non-MediaRenderer UPnP devices
    }
  }

  private async sendSoap(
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

    const res = await fetchWithTimeout(
      controlUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          SOAPAction: `"${serviceType}#${action}"`,
        },
        body: envelope,
      },
      8000
    );

    if (!res.ok) {
      const faultXml = await res.text().catch(() => '');
      const errorCode = extractXmlTag(faultXml, 'errorCode');
      const errorDesc = extractXmlTag(faultXml, 'errorDescription');
      const detail =
        errorCode || errorDesc ? ` (UPnP ${errorCode ?? '?'}: ${errorDesc ?? 'błąd'})` : '';
      throw new Error(
        `Telewizor DLNA zwrócił błąd HTTP ${res.status} dla akcji ${action}${detail}`
      );
    }

    return res.text();
  }
}
