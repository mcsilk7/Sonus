import { createStore, type StoreApi } from 'zustand/vanilla';
import { SonusApiError, type SonusApiClient } from '../api/client';
import type { LoginRequest, RegisterRequest, User } from '../types';

export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isOfflineSession: boolean;
  isBootstrapping: boolean;
  isSubmitting: boolean;
  error: string | null;

  bootstrap: () => Promise<void>;
  login: (payload: LoginRequest) => Promise<void>;
  register: (payload: RegisterRequest) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

export interface CreateAuthStoreOptions {
  loadCachedUser?: () => Promise<User | null> | User | null;
  saveCachedUser?: (user: User | null) => Promise<void> | void;
  isOfflineMode?: () => boolean;
  onOfflineFallback?: () => void;
}

export function createAuthStore(
  apiClient: SonusApiClient,
  options: CreateAuthStoreOptions = {}
): StoreApi<AuthState> {
  return createStore<AuthState>((set) => ({
    user: null,
    isAuthenticated: false,
    isOfflineSession: false,
    isBootstrapping: true,
    isSubmitting: false,
    error: null,

    bootstrap: async () => {
      set({ isBootstrapping: true, error: null });
      const cachedUser = await Promise.resolve(options.loadCachedUser?.()).catch(() => null);
      const tokens = await apiClient.getStoredTokens();

      // If explicitly offline or network unavailable at startup, boot cleanly into Offline Mode
      if (options.isOfflineMode?.()) {
        if (cachedUser) {
          options.onOfflineFallback?.();
          set({
            user: cachedUser,
            isAuthenticated: true,
            isOfflineSession: true,
            isBootstrapping: false,
          });
          return;
        }
        set({
          user: null,
          isAuthenticated: false,
          isOfflineSession: false,
          isBootstrapping: false,
        });
        return;
      }

      if (!tokens?.accessToken) {
        if (cachedUser && options.isOfflineMode?.()) {
          options.onOfflineFallback?.();
          set({
            user: cachedUser,
            isAuthenticated: true,
            isOfflineSession: true,
            isBootstrapping: false,
          });
          return;
        }
        set({
          user: null,
          isAuthenticated: false,
          isOfflineSession: false,
          isBootstrapping: false,
        });
        return;
      }

      try {
        const profile = await apiClient.me();
        await Promise.resolve(options.saveCachedUser?.(profile));
        set({
          user: profile,
          isAuthenticated: true,
          isOfflineSession: false,
          isBootstrapping: false,
        });
      } catch (err) {
        const isServerAuthError =
          err instanceof SonusApiError && (err.status === 401 || err.status === 403);

        // If network is down (or backend unreachable), NEVER force-logout; fall back to Offline Mode!
        if (!isServerAuthError && cachedUser) {
          options.onOfflineFallback?.();
          set({
            user: cachedUser,
            isAuthenticated: true,
            isOfflineSession: true,
            isBootstrapping: false,
          });
          return;
        }

        // If JWT expired while genuinely offline (offline detected), keep cached user for offline library
        if (options.isOfflineMode?.() && cachedUser) {
          options.onOfflineFallback?.();
          set({
            user: cachedUser,
            isAuthenticated: true,
            isOfflineSession: true,
            isBootstrapping: false,
          });
          return;
        }

        await apiClient.clearTokens();
        await Promise.resolve(options.saveCachedUser?.(null));
        set({
          user: null,
          isAuthenticated: false,
          isOfflineSession: false,
          isBootstrapping: false,
        });
      }
    },

    login: async (payload: LoginRequest) => {
      set({ isSubmitting: true, error: null });
      try {
        const res = await apiClient.login(payload);
        await Promise.resolve(options.saveCachedUser?.(res.user));
        set({
          user: res.user,
          isAuthenticated: true,
          isOfflineSession: false,
          isSubmitting: false,
          error: null,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Nie udało się zalogować';
        set({ isSubmitting: false, error: message });
        throw err;
      }
    },

    register: async (payload: RegisterRequest) => {
      set({ isSubmitting: true, error: null });
      try {
        const res = await apiClient.register(payload);
        await Promise.resolve(options.saveCachedUser?.(res.user));
        set({
          user: res.user,
          isAuthenticated: true,
          isOfflineSession: false,
          isSubmitting: false,
          error: null,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Nie udało się utworzyć konta';
        set({ isSubmitting: false, error: message });
        throw err;
      }
    },

    logout: async () => {
      await apiClient.logout();
      await Promise.resolve(options.saveCachedUser?.(null));
      set({
        user: null,
        isAuthenticated: false,
        isOfflineSession: false,
        isSubmitting: false,
        error: null,
      });
    },

    clearError: () => set({ error: null }),
  }));
}
