import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules, Platform } from 'react-native';
import {
  createAuthStore,
  createPlayerStore,
  SonusApiClient,
  type AuthState,
  type AuthTokens,
  type PlayerState,
  type TokenStorage,
} from '@sonus/shared';
import { useStore } from 'zustand';

const STORAGE_KEY = 'sonus.mobile.tokens';
const API_URL_STORAGE_KEY = 'sonus.mobile.apiBaseUrl';

class AsyncStorageTokenStorage implements TokenStorage {
  async getTokens(): Promise<AuthTokens | null> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as Partial<AuthTokens>;
      if (parsed.accessToken && parsed.refreshToken) {
        return {
          accessToken: parsed.accessToken,
          refreshToken: parsed.refreshToken,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  async setTokens(tokens: AuthTokens | null): Promise<void> {
    if (tokens) {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
    } else {
      await AsyncStorage.removeItem(STORAGE_KEY);
    }
  }
}

function detectMetroHostBaseUrl(): string | null {
  try {
    const scriptUrl: unknown = NativeModules?.SourceCode?.scriptURL;
    if (typeof scriptUrl !== 'string' || !scriptUrl.startsWith('http')) {
      return null;
    }
    const match = scriptUrl.match(/^https?:\/\/([^/:]+)/i);
    const host = match?.[1];
    if (!host) {
      return null;
    }
    return `http://${host}:8080/api/v1`;
  } catch {
    return null;
  }
}

// Prefer explicit env var, then the exact host Metro loaded from (works for both
// Wi-Fi LAN IP and USB `adb reverse` localhost), then Android emulator fallback.
const defaultBaseUrl =
  process.env.EXPO_PUBLIC_API_BASE_URL?.trim() ||
  detectMetroHostBaseUrl() ||
  (Platform.OS === 'android'
    ? 'http://10.0.2.2:8080/api/v1'
    : 'http://localhost:8080/api/v1');

export const mobileApiClient = new SonusApiClient({
  baseUrl: defaultBaseUrl,
  storage: new AsyncStorageTokenStorage(),
  onSessionExpired: () => {
    void mobileAuthStore.getState().logout();
    mobilePlayerStore.getState().reset();
  },
});

// Restore user-overridden API URL if previously saved on the device
void AsyncStorage.getItem(API_URL_STORAGE_KEY)
  .then((saved) => {
    if (saved && saved.trim().startsWith('http')) {
      mobileApiClient.setBaseUrl(saved.trim());
    }
  })
  .catch(() => {});

export async function updateMobileApiBaseUrl(rawUrl: string): Promise<string> {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const normalized = withScheme.endsWith('/api/v1') ? withScheme : `${withScheme}/api/v1`;
  mobileApiClient.setBaseUrl(normalized);
  await AsyncStorage.setItem(API_URL_STORAGE_KEY, normalized);
  return normalized;
}

export const mobileAuthStore = createAuthStore(mobileApiClient);
export const mobilePlayerStore = createPlayerStore(mobileApiClient);

export function useMobileAuthStore<T>(selector: (state: AuthState) => T): T {
  return useStore(mobileAuthStore, selector);
}

export function useMobilePlayerStore<T>(selector: (state: PlayerState) => T): T {
  return useStore(mobilePlayerStore, selector);
}
