import { NativeModules } from 'react-native';
import Zeroconf from 'react-native-zeroconf';
import {
  SONUS_CONNECT_DEFAULT_PORT,
  SONUS_CONNECT_SERVICE_TYPE,
  type DiscoveredDevice,
} from '@sonus/shared';

interface ResolvedServicePayload {
  name?: string;
  fullName?: string;
  host?: string;
  port?: number;
  addresses?: string[];
  txt?: Record<string, string>;
}

export interface MdnsScannerCallbacks {
  onStart: () => void;
  onStop: () => void;
  onDeviceFound: (device: Omit<DiscoveredDevice, 'lastSeenAt'>) => void;
  onDeviceRemoved: (deviceId: string) => void;
  onError: (message: string) => void;
}

function pickIpv4(addresses?: string[], fallbackHost?: string): string | null {
  if (Array.isArray(addresses)) {
    const ipv4 = addresses.find((addr) => /^\d{1,3}(\.\d{1,3}){3}$/.test(addr));
    if (ipv4) {
      return ipv4;
    }
    const nonEmpty = addresses.find((addr) => typeof addr === 'string' && addr.trim().length > 0);
    if (nonEmpty) {
      return nonEmpty.trim();
    }
  }
  if (fallbackHost && fallbackHost.trim().length > 0) {
    return fallbackHost.trim().replace(/\.$/, '');
  }
  return null;
}

/**
 * Scans the local Wi-Fi network via `react-native-zeroconf` for:
 * 1. Sonus apps (`_sonus._tcp`)
 * 2. Smart TVs / Chromecast / Google TV / Android TV (`_googlecast._tcp`)
 */
export class MobileMdnsScanner {
  private sonusZeroconf: Zeroconf | null = null;
  private castZeroconf: Zeroconf | null = null;
  private isScanning = false;

  isNativeAvailable(): boolean {
    return Boolean(NativeModules?.RNZeroconf);
  }

  start(callbacks: MdnsScannerCallbacks): boolean {
    if (!this.isNativeAvailable()) {
      callbacks.onStop();
      return false;
    }

    this.stop();

    try {
      const sonusZc = new Zeroconf();
      this.sonusZeroconf = sonusZc;

      sonusZc.on('start', () => {
        this.isScanning = true;
        callbacks.onStart();
      });

      sonusZc.on('stop', () => {
        this.isScanning = false;
        callbacks.onStop();
      });

      sonusZc.on('resolved', (raw: ResolvedServicePayload) => {
        const host = pickIpv4(raw?.addresses, raw?.host);
        if (!host) {
          return;
        }
        const txtPort = raw?.txt?.port ? Number(raw.txt.port) : NaN;
        const port =
          typeof raw?.port === 'number' && raw.port > 0
            ? raw.port
            : Number.isInteger(txtPort) && txtPort > 0
              ? txtPort
              : SONUS_CONNECT_DEFAULT_PORT;

        const displayName =
          raw?.txt?.deviceName?.trim() || raw?.name?.trim() || `Sonus (${host})`;

        const id = raw?.fullName || `sonus:${host}:${port}`;
        callbacks.onDeviceFound({
          id,
          name: displayName,
          host,
          port,
          kind: 'sonus',
          userId: raw?.txt?.userId?.trim() || undefined,
          version: raw?.txt?.version,
          source: 'mdns',
        });
      });

      sonusZc.on('remove', (name: string) => {
        if (typeof name === 'string' && name) {
          callbacks.onDeviceRemoved(name);
        }
      });

      sonusZc.on('error', (err: unknown) => {
        this.isScanning = false;
        callbacks.onStop();
        const msg =
          err instanceof Error
            ? err.message
            : typeof err === 'string'
              ? err
              : 'Błąd skanowania sieci Wi-Fi.';
        callbacks.onError(msg);
      });

      sonusZc.scan(SONUS_CONNECT_SERVICE_TYPE, 'tcp', 'local.');

      // Also scan for Google Cast / Android TV / Google TV receivers on the same Wi-Fi
      try {
        const castZc = new Zeroconf();
        this.castZeroconf = castZc;
        castZc.on('resolved', (raw: ResolvedServicePayload) => {
          const host = pickIpv4(raw?.addresses, raw?.host);
          if (!host) {
            return;
          }
          const port = typeof raw?.port === 'number' && raw.port > 0 ? raw.port : 8009;
          const displayName =
            raw?.txt?.fn?.trim() || raw?.name?.trim() || `Telewizor (${host})`;
          const model = raw?.txt?.md?.trim() || 'Google Cast';
          const id = `chromecast:${raw?.txt?.id || `${host}:${port}`}`;

          callbacks.onDeviceFound({
            id,
            name: displayName,
            host,
            port,
            kind: 'chromecast',
            model,
            source: 'mdns',
          });
        });
        castZc.on('error', () => {
          // Non-fatal if OS limits simultaneous NSD scans
        });
        castZc.scan('googlecast', 'tcp', 'local.');
      } catch {
        this.castZeroconf = null;
      }

      return true;
    } catch (err) {
      this.sonusZeroconf = null;
      this.castZeroconf = null;
      this.isScanning = false;
      callbacks.onStop();
      callbacks.onError(
        err instanceof Error ? err.message : 'Nie udało się uruchomić skanera sieci.'
      );
      return false;
    }
  }

  stop(): void {
    for (const instance of [this.sonusZeroconf, this.castZeroconf]) {
      if (!instance) {
        continue;
      }
      try {
        instance.stop();
        instance.removeDeviceListeners();
      } catch {
        // Ignore cleanup errors
      }
    }
    this.sonusZeroconf = null;
    this.castZeroconf = null;
    this.isScanning = false;
  }

  getScanning(): boolean {
    return this.isScanning;
  }
}
