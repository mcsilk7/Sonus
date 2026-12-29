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
import { createDesktopOfflineAdapter } from './offlineAdapter';

const STORAGE_KEY = 'sonus.desktop.tokens';
const CACHED_USER_KEY = 'sonus.desktop.cachedUser';

class LocalStorageTokenStorage implements TokenStorage {
  getTokens(): AuthTokens | null {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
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

  setTokens(tokens: AuthTokens | null): void {
    try {
      if (tokens) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }
}

function readLocalCachedUser(): User | null {
  try {
    const raw = window.localStorage.getItem(CACHED_USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

function writeLocalCachedUser(user: User | null): void {
  try {
    if (user) {
      window.localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));
    } else {
      window.localStorage.removeItem(CACHED_USER_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

const apiBaseUrl =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) || 'http://localhost:8080/api/v1';

export const apiClient = new SonusApiClient({
  baseUrl: apiBaseUrl,
  storage: new LocalStorageTokenStorage(),
  onSessionExpired: () => {
    // Never force-logout when offline: keep offline library accessible
    if (offlineStore.getState().isOfflineEffective()) {
      return;
    }
    void authStore.getState().logout();
    playerStore.getState().reset();
  },
});

export const desktopOfflineAdapter = createDesktopOfflineAdapter();

export const offlineStore = createOfflineStore({
  apiClient,
  adapter: desktopOfflineAdapter,
  initialOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
});

export const authStore = createAuthStore(apiClient, {
  loadCachedUser: () => offlineStore.getState().cachedUser ?? readLocalCachedUser(),
  saveCachedUser: async (user) => {
    writeLocalCachedUser(user);
    await offlineStore.getState().setCachedUser(user);
  },
  isOfflineMode: () => offlineStore.getState().isOfflineEffective(),
  onOfflineFallback: () => {
    if (offlineStore.getState().isOnline) {
      offlineStore.getState().setOnline(false);
    }
  },
});

export const playerStore = createPlayerStore(apiClient, {
  resolveLocalAudioUri: (trackId) => offlineStore.getState().getTrackLocalUri(trackId),
  isOfflineMode: () => offlineStore.getState().isOfflineEffective(),
  onOfflineHistoryEvent: (entry) => {
    void offlineStore.getState().enqueueHistoryEvent(entry);
  },
});

let inFlightDesktopProbe: Promise<boolean> | null = null;
let consecutiveDesktopFailures = 0;

async function pingDesktopBackendOnce(timeoutMs: number): Promise<boolean> {
  const healthUrl = apiClient.getBaseUrl().replace(/\/api\/v1\/?$/, '') + '/actuator/health';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(healthUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    return res.status >= 200 && res.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function probeDesktopConnectivity(force = false): Promise<boolean> {
  if (inFlightDesktopProbe) {
    return inFlightDesktopProbe;
  }

  inFlightDesktopProbe = (async () => {
    for (let attempt = 0; attempt <= 1; attempt += 1) {
      if (await pingDesktopBackendOnce(6500)) {
        consecutiveDesktopFailures = 0;
        if (!offlineStore.getState().isOnline) {
          offlineStore.getState().setOnline(true);
        }
        return true;
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 900));
      }
    }

    consecutiveDesktopFailures += 1;
    if ((force || consecutiveDesktopFailures >= 2) && offlineStore.getState().isOnline) {
      offlineStore.getState().setOnline(false);
    }
    return false;
  })().finally(() => {
    inFlightDesktopProbe = null;
  });

  return inFlightDesktopProbe;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void probeDesktopConnectivity();
  });
  window.addEventListener('offline', () => {
    // Verify against actual backend before marking offline (Wi-Fi transitions can fire spurious offline events)
    void probeDesktopConnectivity(true);
  });
  window.addEventListener('focus', () => {
    if (!offlineStore.getState().isOnline) {
      void probeDesktopConnectivity();
    }
  });

  // Periodic recovery probe so Desktop never stays permanently stuck in Offline Mode on Wi-Fi
  const scheduleDesktopProbe = () => {
    const isCurrentlyOnline = offlineStore.getState().isOnline;
    const delayMs = isCurrentlyOnline ? 45000 : 5000;
    window.setTimeout(() => {
      void probeDesktopConnectivity().finally(scheduleDesktopProbe);
    }, delayMs);
  };
  void probeDesktopConnectivity().finally(scheduleDesktopProbe);
}

export function useAuthStore<T>(selector: (state: AuthState) => T): T {
  return useStore(authStore, selector);
}

export function usePlayerStore<T>(selector: (state: PlayerState) => T): T {
  return useStore(playerStore, selector);
}

export function useOfflineStore<T>(selector: (state: OfflineState) => T): T {
  return useStore(offlineStore, selector);
}
