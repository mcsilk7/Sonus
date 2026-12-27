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

const STORAGE_KEY = 'sonus.desktop.tokens';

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

const apiBaseUrl =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) || 'http://localhost:8080/api/v1';

export const apiClient = new SonusApiClient({
  baseUrl: apiBaseUrl,
  storage: new LocalStorageTokenStorage(),
  onSessionExpired: () => {
    void authStore.getState().logout();
    playerStore.getState().reset();
  },
});

export const authStore = createAuthStore(apiClient);
export const playerStore = createPlayerStore(apiClient);

export function useAuthStore<T>(selector: (state: AuthState) => T): T {
  return useStore(authStore, selector);
}

export function usePlayerStore<T>(selector: (state: PlayerState) => T): T {
  return useStore(playerStore, selector);
}
