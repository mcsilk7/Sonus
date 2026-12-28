import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules, Platform } from 'react-native';
import {
  createAuthStore,
  createOfflineStore,
  createPlayerStore,
  SonusApiClient,
  type AuthState,
  type AuthTokens,
  type OfflineState,
  type PlayerState,
  type TokenStorage,
  type User,
} from '@sonus/shared';
import { useStore } from 'zustand';
import { MobileOfflineAdapter } from '../offline/mobileOfflineAdapter';

const STORAGE_KEY = 'sonus.mobile.tokens';
const API_URL_STORAGE_KEY = 'sonus.mobile.apiBaseUrl';
const CACHED_USER_KEY = 'sonus.mobile.cachedUser';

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

async function readCachedUser(): Promise<User | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHED_USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

async function writeCachedUser(user: User | null): Promise<void> {
  try {
    if (user) {
      await AsyncStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));
    } else {
      await AsyncStorage.removeItem(CACHED_USER_KEY);
    }
  } catch {
    // Ignore AsyncStorage write errors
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
    if (mobileOfflineStore.getState().isOfflineEffective()) {
      return;
    }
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

export const mobileOfflineAdapter = new MobileOfflineAdapter();

export const mobileOfflineStore = createOfflineStore({
  apiClient: mobileApiClient,
  adapter: mobileOfflineAdapter,
  initialOnline: true,
});

export const mobileAuthStore = createAuthStore(mobileApiClient, {
  loadCachedUser: async () =>
    mobileOfflineStore.getState().cachedUser ?? (await readCachedUser()),
  saveCachedUser: async (user) => {
    await writeCachedUser(user);
    await mobileOfflineStore.getState().setCachedUser(user);
  },
  isOfflineMode: () => mobileOfflineStore.getState().isOfflineEffective(),
  onOfflineFallback: () => {
    if (mobileOfflineStore.getState().isOnline) {
      mobileOfflineStore.getState().setOnline(false);
    }
  },
});

export const mobilePlayerStore = createPlayerStore(mobileApiClient, {
  resolveLocalAudioUri: (trackId) => mobileOfflineStore.getState().getTrackLocalUri(trackId),
  isOfflineMode: () => mobileOfflineStore.getState().isOfflineEffective(),
  onOfflineHistoryEvent: (entry) => {
    void mobileOfflineStore.getState().enqueueHistoryEvent(entry);
  },
});

export function startMobileNetworkListener(): () => void {
  // Guard: @react-native-community/netinfo throws on import if native module isn't compiled into the APK yet
  if (NativeModules?.RNCNetInfo) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const NetInfo = require('@react-native-community/netinfo').default as {
        fetch: () => Promise<{ isConnected: boolean | null; isInternetReachable: boolean | null }>;
        addEventListener: (
          cb: (state: { isConnected: boolean | null; isInternetReachable: boolean | null }) => void
        ) => () => void;
      };

      void NetInfo.fetch()
        .then((state) => {
          const online = Boolean(state.isConnected && state.isInternetReachable !== false);
          mobileOfflineStore.getState().setOnline(online);
        })
        .catch(() => {});

      return NetInfo.addEventListener((state) => {
        const online = Boolean(state.isConnected && state.isInternetReachable !== false);
        mobileOfflineStore.getState().setOnline(online);
      });
    } catch {
      // Fall through to lightweight health probe fallback
    }
  }

  return () => {};
}

export function useMobileAuthStore<T>(selector: (state: AuthState) => T): T {
  return useStore(mobileAuthStore, selector);
}

export function useMobilePlayerStore<T>(selector: (state: PlayerState) => T): T {
  return useStore(mobilePlayerStore, selector);
}

export function useMobileOfflineStore<T>(selector: (state: OfflineState) => T): T {
  return useStore(mobileOfflineStore, selector);
}
