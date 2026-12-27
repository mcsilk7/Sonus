import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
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

// Android emulator maps host localhost to 10.0.2.2; physical devices can override via
// EXPO_PUBLIC_API_BASE_URL (e.g. http://localhost:8080/api/v1 with `adb reverse`).
const defaultBaseUrl =
  process.env.EXPO_PUBLIC_API_BASE_URL?.trim() ||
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

export const mobileAuthStore = createAuthStore(mobileApiClient);
export const mobilePlayerStore = createPlayerStore(mobileApiClient);

export function useMobileAuthStore<T>(selector: (state: AuthState) => T): T {
  return useStore(mobileAuthStore, selector);
}

export function useMobilePlayerStore<T>(selector: (state: PlayerState) => T): T {
  return useStore(mobilePlayerStore, selector);
}
