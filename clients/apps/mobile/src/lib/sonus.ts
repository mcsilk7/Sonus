import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, NativeModules, Platform } from 'react-native';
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

async function pingBackendOnce(apiBaseUrl: string, timeoutMs: number): Promise<boolean> {
  const healthUrl = apiBaseUrl.replace(/\/api\/v1\/?$/, '') + '/actuator/health';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(healthUrl, {
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
      signal: controller.signal,
    });
    return res.status >= 200 && res.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function pingBackend(apiBaseUrl: string, timeoutMs = 6500, retries = 1): Promise<boolean> {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (await pingBackendOnce(apiBaseUrl, timeoutMs)) {
      return true;
    }
    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
  }
  return false;
}

async function getCandidateApiUrls(): Promise<string[]> {
  const candidates: string[] = [];
  const pushUnique = (url: string | null | undefined) => {
    const clean = url?.trim().replace(/\/+$/, '');
    if (clean && clean.startsWith('http') && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  const current = mobileApiClient.getBaseUrl();
  const envUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
  const isProdHttps =
    current.startsWith('https://') || Boolean(envUrl && envUrl.startsWith('https://'));

  pushUnique(current);
  pushUnique(envUrl);
  if (!isProdHttps) {
    pushUnique(detectMetroHostBaseUrl());
  }
  try {
    const saved = await AsyncStorage.getItem(API_URL_STORAGE_KEY);
    pushUnique(saved);
  } catch {
    // Ignore AsyncStorage read errors
  }
  if (!isProdHttps) {
    pushUnique('http://localhost:8080/api/v1');
    if (Platform.OS === 'android') {
      pushUnique('http://10.0.2.2:8080/api/v1');
    }
  }
  return candidates;
}

let inFlightMobileProbe: Promise<boolean> | null = null;
let consecutiveMobileFailures = 0;

export async function probeMobileConnectivity(force = false): Promise<boolean> {
  if (inFlightMobileProbe) {
    return inFlightMobileProbe;
  }

  inFlightMobileProbe = (async () => {
    const current = mobileApiClient.getBaseUrl();
    if (await pingBackend(current, 6500, 1)) {
      consecutiveMobileFailures = 0;
      if (!mobileOfflineStore.getState().isOnline) {
        mobileOfflineStore.getState().setOnline(true);
      }
      return true;
    }

    const candidates = await getCandidateApiUrls();
    for (const url of candidates) {
      if (url === current) {
        continue;
      }
      if (await pingBackend(url, 5000, 0)) {
        consecutiveMobileFailures = 0;
        mobileApiClient.setBaseUrl(url);
        void AsyncStorage.setItem(API_URL_STORAGE_KEY, url).catch(() => {});
        if (!mobileOfflineStore.getState().isOnline) {
          mobileOfflineStore.getState().setOnline(true);
        }
        return true;
      }
    }

    consecutiveMobileFailures += 1;
    // Require 2 consecutive failed probes (unless forced or already offline) to ignore transient Wi-Fi handoffs
    if ((force || consecutiveMobileFailures >= 2) && mobileOfflineStore.getState().isOnline) {
      mobileOfflineStore.getState().setOnline(false);
    }
    return false;
  })().finally(() => {
    inFlightMobileProbe = null;
  });

  return inFlightMobileProbe;
}

export async function initializeMobileApiUrl(): Promise<boolean> {
  const configuredEnvUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
  try {
    const saved = await AsyncStorage.getItem(API_URL_STORAGE_KEY);
    const trimmedSaved = saved?.trim();
    const isSavedLocalDev =
      Boolean(trimmedSaved) &&
      /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.|10\.)/i.test(trimmedSaved!);
    const isEnvPublicHttps = Boolean(configuredEnvUrl && configuredEnvUrl.startsWith('https://'));

    if (trimmedSaved && trimmedSaved.startsWith('http') && !(isSavedLocalDev && isEnvPublicHttps)) {
      mobileApiClient.setBaseUrl(trimmedSaved);
    } else if (isEnvPublicHttps && configuredEnvUrl) {
      mobileApiClient.setBaseUrl(configuredEnvUrl);
      await AsyncStorage.setItem(API_URL_STORAGE_KEY, configuredEnvUrl);
    }
  } catch {
    // Ignore AsyncStorage read errors
  }
  return probeMobileConnectivity();
}

export async function updateMobileApiBaseUrl(rawUrl: string): Promise<string> {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const normalized = withScheme.endsWith('/api/v1') ? withScheme : `${withScheme}/api/v1`;
  mobileApiClient.setBaseUrl(normalized);
  await AsyncStorage.setItem(API_URL_STORAGE_KEY, normalized);
  void probeMobileConnectivity();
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
  const cleanups: Array<() => void> = [];

  // Re-probe whenever the app returns to foreground
  const appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      void probeMobileConnectivity();
    }
  });
  cleanups.push(() => appStateSub.remove());

  let hasNativeNetInfo = false;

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

      const handleNetState = (state: {
        isConnected: boolean | null;
        isInternetReachable: boolean | null;
      }) => {
        // Only go offline immediately when the OS explicitly reports no network interface at all.
        // On Wi-Fi, isInternetReachable frequently reports false/null due to Google 204 probe quirks
        // even when our Sonus server is reachable — always verify against /actuator/health instead.
        if (state.isConnected === false) {
          consecutiveMobileFailures = 2;
          mobileOfflineStore.getState().setOnline(false);
        } else {
          void probeMobileConnectivity();
        }
      };

      void NetInfo.fetch().then(handleNetState).catch(() => {});
      cleanups.push(NetInfo.addEventListener(handleNetState));
      hasNativeNetInfo = true;
    } catch {
      // Fall through to lightweight health probe fallback
    }
  }

  // Periodic reachability probe: recovers online status even without native RNCNetInfo
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const schedulePoll = () => {
    if (stopped) {
      return;
    }
    const isCurrentlyOnline = mobileOfflineStore.getState().isOnline;
    const delayMs = isCurrentlyOnline ? (hasNativeNetInfo ? 45000 : 25000) : 6000;
    pollTimer = setTimeout(() => {
      void probeMobileConnectivity().finally(schedulePoll);
    }, delayMs);
  };
  schedulePoll();

  cleanups.push(() => {
    stopped = true;
    if (pollTimer) {
      clearTimeout(pollTimer);
    }
  });

  return () => {
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        // Ignore cleanup errors
      }
    }
  };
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
