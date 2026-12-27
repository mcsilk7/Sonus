import { createStore, type StoreApi } from 'zustand/vanilla';
import type { SonusApiClient } from '../api/client';
import type { LoginRequest, RegisterRequest, User } from '../types';

export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isBootstrapping: boolean;
  isSubmitting: boolean;
  error: string | null;

  bootstrap: () => Promise<void>;
  login: (payload: LoginRequest) => Promise<void>;
  register: (payload: RegisterRequest) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

export function createAuthStore(apiClient: SonusApiClient): StoreApi<AuthState> {
  return createStore<AuthState>((set) => ({
    user: null,
    isAuthenticated: false,
    isBootstrapping: true,
    isSubmitting: false,
    error: null,

    bootstrap: async () => {
      set({ isBootstrapping: true, error: null });
      try {
        const tokens = await apiClient.getStoredTokens();
        if (!tokens?.accessToken) {
          set({ user: null, isAuthenticated: false, isBootstrapping: false });
          return;
        }
        const profile = await apiClient.me();
        set({ user: profile, isAuthenticated: true, isBootstrapping: false });
      } catch {
        await apiClient.clearTokens();
        set({ user: null, isAuthenticated: false, isBootstrapping: false });
      }
    },

    login: async (payload: LoginRequest) => {
      set({ isSubmitting: true, error: null });
      try {
        const res = await apiClient.login(payload);
        set({
          user: res.user,
          isAuthenticated: true,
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
        set({
          user: res.user,
          isAuthenticated: true,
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
      set({
        user: null,
        isAuthenticated: false,
        isSubmitting: false,
        error: null,
      });
    },

    clearError: () => set({ error: null }),
  }));
}
