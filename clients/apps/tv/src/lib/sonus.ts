import AsyncStorage from '@react-native-async-storage/async-storage';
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

const TOKEN_STORAGE_KEY = 'sonus.tv.tokens';

class AsyncStorageTokenStorage implements TokenStorage {
  async getTokens(): Promise<AuthTokens | null> {
    try {
      const raw = await AsyncStorage.getItem(TOKEN_STORAGE_KEY);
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
    try {
      if (tokens) {
        await AsyncStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(tokens));
      } else {
        await AsyncStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
}

const DEFAULT_TV_API_BASE_URL = 'https://dziadek-server.tailf7e0c6.ts.net/api/v1';

export const tvApiBaseUrl =
  (process.env.EXPO_PUBLIC_API_BASE_URL && process.env.EXPO_PUBLIC_API_BASE_URL.trim()) ||
  DEFAULT_TV_API_BASE_URL;

export const tvApiClient = new SonusApiClient({
  baseUrl: tvApiBaseUrl,
  storage: new AsyncStorageTokenStorage(),
  onSessionExpired: () => {
    void tvAuthStore.getState().logout();
    tvPlayerStore.getState().reset();
  },
});

export const tvAuthStore = createAuthStore(tvApiClient);

export const tvPlayerStore = createPlayerStore(tvApiClient);

export function useTvAuthStore<T>(selector: (state: AuthState) => T): T {
  return useStore(tvAuthStore, selector);
}

export function useTvPlayerStore<T>(selector: (state: PlayerState) => T): T {
  return useStore(tvPlayerStore, selector);
}
