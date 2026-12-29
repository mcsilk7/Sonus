import { NativeModules } from 'react-native';
import Zeroconf from 'react-native-zeroconf';
import type { ConnectDevice } from '@sonus/shared';

interface ResolvedServicePayload {
  name?: string;
  fullName?: string;
  host?: string;
  port?: number;
  addresses?: string[];
  txt?: Record<string, string>;
}

export interface CastMdnsCallbacks {
  onDeviceFound: (device: ConnectDevice) => void;
  onDeviceRemoved: (deviceId: string) => void;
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
 * Discovers Chromecast / Google TV / Android TV devices on the local Wi-Fi via `_googlecast._tcp`.
 * Sonus ↔ Sonus device discovery is handled reliably by Spring Boot WebSocket (STOMP).
 */
export class MobileMdnsScanner {
  private castZeroconf: Zeroconf | null = null;
  private isScanning = false;

  isNativeAvailable(): boolean {
    return Boolean(NativeModules?.RNZeroconf);
  }

  start(callbacks: CastMdnsCallbacks): boolean {
    if (!this.isNativeAvailable()) {
      return false;
    }
    this.stop();

    try {
      const castZc = new Zeroconf();
      this.castZeroconf = castZc;

      castZc.on('start', () => {
        this.isScanning = true;
      });

      castZc.on('stop', () => {
        this.isScanning = false;
      });

      castZc.on('resolved', (raw: ResolvedServicePayload) => {
        const host = pickIpv4(raw?.addresses, raw?.host);
        if (!host) {
          return;
        }
        const port = typeof raw?.port === 'number' && raw.port > 0 ? raw.port : 8009;
        const displayName =
          raw?.txt?.fn?.trim() || raw?.name?.trim() || `Smart TV (${host})`;
        const model = raw?.txt?.md?.trim() || 'Google Cast';
        const deviceId = `chromecast:${raw?.txt?.id || `${host}:${port}`}`;

        callbacks.onDeviceFound({
          deviceId,
          deviceName: displayName,
          type: 'CHROMECAST',
          platform: 'chromecast',
          isOnline: true,
          isActive: false,
          lastSeenAt: Date.now(),
          host,
          port,
          model,
        });
      });

      castZc.on('remove', (name: string) => {
        if (typeof name === 'string' && name) {
          callbacks.onDeviceRemoved(name);
        }
      });

      castZc.on('error', () => {
        this.isScanning = false;
      });

      castZc.scan('googlecast', 'tcp', 'local.');
      return true;
    } catch {
      this.castZeroconf = null;
      this.isScanning = false;
      return false;
    }
  }

  stop(): void {
    if (this.castZeroconf) {
      try {
        this.castZeroconf.stop();
        this.castZeroconf.removeDeviceListeners();
      } catch {
        // Ignore cleanup errors
      }
      this.castZeroconf = null;
    }
    this.isScanning = false;
  }

  getScanning(): boolean {
    return this.isScanning;
  }
}
