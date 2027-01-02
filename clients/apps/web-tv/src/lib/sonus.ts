import {
  connectStore,
  createAuthStore,
  createPlayerStore,
  SonusApiClient,
  type AuthState,
  type AuthTokens,
  type ConnectStoreState,
  type PlayerState,
  type TokenStorage,
} from '@sonus/shared';
import { useStore } from 'zustand';

const TOKEN_STORAGE_KEY = 'sonus.webtv.tokens';
const DEFAULT_PROD_API = 'https://dziadek-server.tailf7e0c6.ts.net/api/v1';

class LocalStorageTokenStorage implements TokenStorage {
  getTokens(): AuthTokens | null {
    try {
      const raw = window.localStorage.getItem(TOKEN_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<AuthTokens>;
      if (parsed.accessToken && parsed.refreshToken) {
        return { accessToken: parsed.accessToken, refreshToken: parsed.refreshToken };
      }
      return null;
    } catch {
      return null;
    }
  }

  setTokens(tokens: AuthTokens | null): void {
    try {
      if (tokens) {
        window.localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(tokens));
      } else {
        window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
}

function resolveApiBaseUrl(): string {
  const envUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (envUrl && envUrl.trim().length > 0) {
    return envUrl.trim();
  }
  if (typeof window !== 'undefined') {
    const { protocol, hostname, port, origin } = window.location;
    if ((protocol === 'https:' || protocol === 'http:') && port !== '5174' && port !== '4173') {
      if (hostname && hostname !== 'localhost' && hostname !== '127.0.0.1') {
        return `${origin}/api/v1`;
      }
      if (port === '8080') {
        return `${origin}/api/v1`;
      }
    }
  }
  return DEFAULT_PROD_API;
}

export const tvApiClient = new SonusApiClient({
  baseUrl: resolveApiBaseUrl(),
  storage: new LocalStorageTokenStorage(),
  onSessionExpired: () => {
    void tvAuthStore.getState().logout();
    tvPlayerStore.getState().reset();
  },
});

export const tvAuthStore = createAuthStore(tvApiClient);
export const tvPlayerStore = createPlayerStore(tvApiClient);
export const tvConnectStore = connectStore;

export function useTvAuthStore<T>(selector: (state: AuthState) => T): T {
  return useStore(tvAuthStore, selector);
}

export function useTvPlayerStore<T>(selector: (state: PlayerState) => T): T {
  return useStore(tvPlayerStore, selector);
}

export function useTvConnectStore<T>(selector: (state: ConnectStoreState) => T): T {
  return useStore(tvConnectStore, selector);
}
