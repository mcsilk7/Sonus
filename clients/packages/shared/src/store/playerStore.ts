import { createStore, type StoreApi } from 'zustand/vanilla';
import type { SonusApiClient } from '../api/client';
import type { OfflineHistoryEntry, PlaybackResponse, RepeatMode, Track } from '../types';

export interface CreatePlayerStoreOptions {
  resolveLocalAudioUri?: (trackId: string) => Promise<string | null> | string | null;
  isOfflineMode?: () => boolean;
  onOfflineHistoryEvent?: (entry: OfflineHistoryEntry) => void;
}

export interface PlayerState {
  queue: Track[];
  currentIndex: number;
  currentTrack: Track | null;
  playback: PlaybackResponse | null;
  resolvedAudioUrl: string | null;
  isPlaying: boolean;
  isLoadingTrack: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  isMuted: boolean;
  repeatMode: RepeatMode;
  shuffle: boolean;
  autoplayEnabled: boolean;
  autoplayStartIndex: number | null;
  isFetchingAutoplay: boolean;
  error: string | null;

  playTrack: (track: Track, contextQueue?: Track[]) => Promise<void>;
  playQueue: (tracks: Track[], startIndex?: number) => Promise<void>;
  playIndex: (index: number, reportPreviousAsSkipped?: boolean) => Promise<void>;
  addToQueue: (track: Track) => void;
  playNext: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  clearQueue: () => void;
  nextTrack: (wasSkipped?: boolean) => Promise<void>;
  previousTrack: () => Promise<void>;
  handleTrackEnded: () => Promise<void>;
  togglePlayPause: () => void;
  setIsPlaying: (isPlaying: boolean) => void;
  setProgress: (positionMs: number, durationMs?: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  cycleRepeatMode: () => void;
  toggleShuffle: () => void;
  toggleAutoplay: () => void;
  setAutoplayEnabled: (enabled: boolean) => void;
  fetchAutoplayTracks: () => Promise<Track[]>;
  syncTrackLiked: (trackId: string, liked: boolean) => void;
  reset: () => void;
}

const MIN_SKIP_REPORT_MS = 1000;
const AUTOPLAY_PREFETCH_THRESHOLD = 1;
const AUTOPLAY_BATCH_LIMIT = 8;

export function createPlayerStore(
  apiClient: SonusApiClient,
  options: CreatePlayerStoreOptions = {}
): StoreApi<PlayerState> {
  let loadSequence = 0;
  let autoplayInFlight: Promise<Track[]> | null = null;

  const reportHistoryFireAndForget = (
    track: Track | null,
    listenedMs: number,
    completed: boolean,
    skipped: boolean
  ): void => {
    if (!track) {
      return;
    }
    if (!completed && skipped && listenedMs < MIN_SKIP_REPORT_MS) {
      return;
    }
    const clampedMs = Math.max(0, Math.round(listenedMs));
    const playedAt = new Date().toISOString();

    if (options.isOfflineMode?.()) {
      options.onOfflineHistoryEvent?.({
        trackId: track.id,
        listenedMs: clampedMs,
        completed,
        skipped,
        playedAt,
      });
      return;
    }

    void apiClient
      .recordPlay({
        trackId: track.id,
        listenedMs: clampedMs,
        completed,
        skipped,
      })
      .catch(() => {
        // Buffer offline if network dropped mid-session so AI recommendations don't lose the play
        options.onOfflineHistoryEvent?.({
          trackId: track.id,
          listenedMs: clampedMs,
          completed,
          skipped,
          playedAt,
        });
      });
  };

  return createStore<PlayerState>((set, get) => {
    const fetchAutoplayTracks = async (): Promise<Track[]> => {
      if (autoplayInFlight) {
        return autoplayInFlight;
      }

      if (options.isOfflineMode?.()) {
        return [];
      }

      const snapshot = get();
      if (!snapshot.autoplayEnabled || snapshot.queue.length === 0 || snapshot.currentIndex < 0) {
        return [];
      }

      const startSeed = Math.max(0, snapshot.currentIndex - 2);
      const seedIds = snapshot.queue
        .slice(startSeed, snapshot.currentIndex + 1)
        .map((t) => t.id)
        .filter((id, idx, arr) => arr.indexOf(id) === idx);

      if (seedIds.length === 0) {
        return [];
      }

      const excludeTrackIds = snapshot.queue.map((t) => t.id).slice(-150);

      autoplayInFlight = (async () => {
        set({ isFetchingAutoplay: true });
        try {
          const existingIds = new Set(get().queue.map((t) => t.id));
          const freshTracks: Track[] = [];

          const collectUnique = (candidates: Track[]) => {
            for (const track of candidates) {
              if (!track?.id || existingIds.has(track.id)) {
                continue;
              }
              existingIds.add(track.id);
              freshTracks.push(track);
              if (freshTracks.length >= AUTOPLAY_BATCH_LIMIT) {
                break;
              }
            }
          };

          // 1. Primary: session-based AI Autoplay recommendations
          try {
            const response = await apiClient.getAutoplayRecommendations({
              trackIds: seedIds,
              excludeTrackIds,
              limit: AUTOPLAY_BATCH_LIMIT,
            });
            collectUnique(
              (response.items ?? [])
                .filter((item) => Boolean(item?.track?.id))
                .map((item) => ({
                  ...item.track,
                  liked: item.isLiked ?? item.track.liked,
                }))
            );
          } catch {
            // Fall through to personalized home recommendations
          }

          // 2. Fallback: "Dla Ciebie" personalized recommendations if autoplay returned empty/failed
          if (freshTracks.length === 0) {
            try {
              const homeRes = await apiClient.getHomeRecommendations(20);
              collectUnique(
                (homeRes.items ?? [])
                  .filter((item) => Boolean(item?.track?.id))
                  .map((item) => ({
                    ...item.track,
                    liked: item.isLiked ?? item.track.liked,
                  }))
              );
            } catch {
              // Fall through to catalog fallback
            }
          }

          // 3. Last-resort fallback: catalog tracks not yet in the queue
          if (freshTracks.length === 0) {
            try {
              const catalogRes = await apiClient.listTracks(undefined, 0, 20);
              collectUnique(catalogRes.items ?? []);
            } catch {
              // Offline or backend unreachable
            }
          }

          if (freshTracks.length > 0 && get().queue.length > 0) {
            set((state) => ({
              queue: [...state.queue, ...freshTracks],
              autoplayStartIndex:
                state.autoplayStartIndex ?? state.queue.length,
            }));
          }
          return freshTracks;
        } finally {
          set({ isFetchingAutoplay: false });
          autoplayInFlight = null;
        }
      })();

      return autoplayInFlight;
    };

    const maybePrefetchAutoplay = (index: number): void => {
      const state = get();
      if (!state.autoplayEnabled || state.repeatMode === 'ONE' || state.queue.length === 0) {
        return;
      }
      const remainingAfterCurrent = state.queue.length - 1 - index;
      if (remainingAfterCurrent <= AUTOPLAY_PREFETCH_THRESHOLD) {
        void fetchAutoplayTracks();
      }
    };

    const loadIndex = async (index: number): Promise<void> => {
      const { queue } = get();
      if (index < 0 || index >= queue.length) {
        return;
      }

      const track = queue[index];
      const requestId = ++loadSequence;

      set({
        currentIndex: index,
        currentTrack: track,
        isLoadingTrack: true,
        isPlaying: false,
        positionMs: 0,
        durationMs: track.durationMs ?? 0,
        playback: null,
        resolvedAudioUrl: null,
        error: null,
      });

      maybePrefetchAutoplay(index);

      try {
        // Offline-First Playback: always prefer locally downloaded audio if available
        const localUri = await Promise.resolve(
          options.resolveLocalAudioUri?.(track.id)
        ).catch(() => null);

        if (requestId !== loadSequence) {
          return;
        }

        if (localUri) {
          set({
            playback: {
              trackId: track.id,
              mode: 'PRESIGNED_URL',
              streamUrl: localUri,
              mimeType: null,
              cached: true,
              expiresInSeconds: null,
            },
            resolvedAudioUrl: localUri,
            isLoadingTrack: false,
            isPlaying: true,
            error: null,
          });
          return;
        }

        if (options.isOfflineMode?.()) {
          set({
            isLoadingTrack: false,
            isPlaying: false,
            error: 'Ten utwór nie jest pobrany. Przejdź online lub wybierz utwór z zakładki Pobrane.',
          });
          return;
        }

        const playback = await apiClient.resolvePlayback(track.id);
        if (requestId !== loadSequence) {
          return;
        }
        const resolvedAudioUrl = apiClient.resolveAudioSourceUrl(playback);
        set({
          playback,
          resolvedAudioUrl,
          isLoadingTrack: false,
          isPlaying: true,
          error: null,
        });
      } catch (err) {
        if (requestId !== loadSequence) {
          return;
        }
        const message = err instanceof Error ? err.message : 'Nie udało się uruchomić odtwarzania';
        set({
          isLoadingTrack: false,
          isPlaying: false,
          error: message,
        });
      }
    };

    const pickNextIndex = (state: PlayerState): number => {
      const { queue, currentIndex, shuffle, repeatMode } = state;
      if (queue.length === 0) {
        return -1;
      }
      if (shuffle && queue.length > 1) {
        let randomIndex = currentIndex;
        while (randomIndex === currentIndex) {
          randomIndex = Math.floor(Math.random() * queue.length);
        }
        return randomIndex;
      }
      if (currentIndex + 1 < queue.length) {
        return currentIndex + 1;
      }
      if (repeatMode === 'ALL') {
        return 0;
      }
      return -1;
    };

    const advanceOrAutoplay = async (): Promise<void> => {
      const state = get();
      const targetIndex = pickNextIndex(state);
      if (targetIndex >= 0) {
        await loadIndex(targetIndex);
        return;
      }

      if (state.autoplayEnabled && state.currentTrack) {
        await fetchAutoplayTracks();
        const latest = get();
        const nextIdx = latest.currentIndex + 1;
        if (nextIdx >= 0 && nextIdx < latest.queue.length) {
          await loadIndex(nextIdx);
          return;
        }
      }

      set({ isPlaying: false, positionMs: 0 });
    };

    return {
      queue: [],
      currentIndex: -1,
      currentTrack: null,
      playback: null,
      resolvedAudioUrl: null,
      isPlaying: false,
      isLoadingTrack: false,
      positionMs: 0,
      durationMs: 0,
      volume: 0.85,
      isMuted: false,
      repeatMode: 'OFF',
      shuffle: false,
      autoplayEnabled: true,
      autoplayStartIndex: null,
      isFetchingAutoplay: false,
      error: null,

      playTrack: async (track, contextQueue) => {
        const prev = get();
        if (prev.currentTrack && prev.currentTrack.id !== track.id) {
          reportHistoryFireAndForget(prev.currentTrack, prev.positionMs, false, true);
        }

        if (contextQueue && contextQueue.length > 0) {
          const foundIdx = contextQueue.findIndex((t) => t.id === track.id);
          const nextQueue = foundIdx >= 0 ? [...contextQueue] : [track, ...contextQueue];
          const targetIndex = foundIdx >= 0 ? foundIdx : 0;
          set({ queue: nextQueue, autoplayStartIndex: null });
          await loadIndex(targetIndex);
          return;
        }

        const existingIndex = prev.queue.findIndex((t) => t.id === track.id);
        if (existingIndex >= 0) {
          await loadIndex(existingIndex);
        } else {
          const nextQueue = [...prev.queue, track];
          set({ queue: nextQueue });
          await loadIndex(nextQueue.length - 1);
        }
      },

      playQueue: async (tracks, startIndex = 0) => {
        if (tracks.length === 0) {
          return;
        }
        const safeIndex = Math.min(Math.max(0, startIndex), tracks.length - 1);
        set({ queue: [...tracks], autoplayStartIndex: null });
        await loadIndex(safeIndex);
      },

      playIndex: async (index, reportPreviousAsSkipped = true) => {
        const prev = get();
        if (reportPreviousAsSkipped && prev.currentTrack) {
          reportHistoryFireAndForget(prev.currentTrack, prev.positionMs, false, true);
        }
        await loadIndex(index);
      },

      addToQueue: (track) => {
        set((state) => ({ queue: [...state.queue, track] }));
      },

      playNext: (track) => {
        set((state) => {
          const nextQueue = [...state.queue];
          const insertAt = state.currentIndex >= 0 ? state.currentIndex + 1 : 0;
          nextQueue.splice(insertAt, 0, track);
          return { queue: nextQueue };
        });
      },

      removeFromQueue: (index) => {
        set((state) => {
          if (index < 0 || index >= state.queue.length) {
            return state;
          }
          const nextQueue = state.queue.filter((_, idx) => idx !== index);
          let nextIndex = state.currentIndex;
          if (index < state.currentIndex) {
            nextIndex = state.currentIndex - 1;
          } else if (index === state.currentIndex) {
            nextIndex = Math.min(state.currentIndex, nextQueue.length - 1);
          }
          return {
            queue: nextQueue,
            currentIndex: nextQueue.length === 0 ? -1 : nextIndex,
            currentTrack: nextQueue.length === 0 ? null : state.currentTrack,
          };
        });
      },

      clearQueue: () => {
        loadSequence++;
        set({
          queue: [],
          currentIndex: -1,
          currentTrack: null,
          playback: null,
          resolvedAudioUrl: null,
          isPlaying: false,
          isLoadingTrack: false,
          positionMs: 0,
          durationMs: 0,
          autoplayStartIndex: null,
          error: null,
        });
      },

      nextTrack: async (wasSkipped = true) => {
        const state = get();
        if (state.currentTrack) {
          reportHistoryFireAndForget(
            state.currentTrack,
            state.positionMs,
            !wasSkipped,
            wasSkipped
          );
        }

        await advanceOrAutoplay();
      },

      previousTrack: async () => {
        const state = get();
        if (state.queue.length === 0 || state.currentIndex < 0) {
          return;
        }
        if (state.positionMs > 3000) {
          set({ positionMs: 0 });
          return;
        }
        const prevIndex =
          state.currentIndex > 0
            ? state.currentIndex - 1
            : state.repeatMode === 'ALL'
              ? state.queue.length - 1
              : 0;
        if (state.currentTrack && prevIndex !== state.currentIndex) {
          reportHistoryFireAndForget(state.currentTrack, state.positionMs, false, true);
        }
        await loadIndex(prevIndex);
      },

      handleTrackEnded: async () => {
        const state = get();
        if (state.currentTrack) {
          reportHistoryFireAndForget(
            state.currentTrack,
            Math.max(state.positionMs, state.durationMs),
            true,
            false
          );
        }

        if (state.repeatMode === 'ONE' && state.currentIndex >= 0) {
          set({ positionMs: 0, isPlaying: true });
          return;
        }

        await advanceOrAutoplay();
      },

      togglePlayPause: () => {
        const { currentTrack, isPlaying } = get();
        if (!currentTrack) {
          return;
        }
        set({ isPlaying: !isPlaying });
      },

      setIsPlaying: (isPlaying) => set({ isPlaying }),

      setProgress: (positionMs, durationMs) => {
        set((state) => ({
          positionMs,
          durationMs:
            durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0
              ? durationMs
              : state.durationMs,
        }));
      },

      setVolume: (volume) => {
        const clamped = Math.min(1, Math.max(0, volume));
        set({ volume: clamped, isMuted: clamped === 0 });
      },

      toggleMute: () => set((state) => ({ isMuted: !state.isMuted })),

      cycleRepeatMode: () => {
        set((state) => {
          const order: RepeatMode[] = ['OFF', 'ALL', 'ONE'];
          const next = order[(order.indexOf(state.repeatMode) + 1) % order.length];
          return { repeatMode: next };
        });
      },

      toggleShuffle: () => set((state) => ({ shuffle: !state.shuffle })),

      toggleAutoplay: () => {
        const nextEnabled = !get().autoplayEnabled;
        set({ autoplayEnabled: nextEnabled });
        if (nextEnabled) {
          const idx = get().currentIndex;
          if (idx >= 0) {
            maybePrefetchAutoplay(idx);
          }
        }
      },

      setAutoplayEnabled: (enabled) => {
        set({ autoplayEnabled: enabled });
        if (enabled) {
          const idx = get().currentIndex;
          if (idx >= 0) {
            maybePrefetchAutoplay(idx);
          }
        }
      },

      fetchAutoplayTracks,

      syncTrackLiked: (trackId, liked) => {
        set((state) => ({
          queue: state.queue.map((item) => (item.id === trackId ? { ...item, liked } : item)),
          currentTrack:
            state.currentTrack?.id === trackId
              ? { ...state.currentTrack, liked }
              : state.currentTrack,
        }));
      },

      reset: () => {
        loadSequence++;
        set({
          queue: [],
          currentIndex: -1,
          currentTrack: null,
          playback: null,
          resolvedAudioUrl: null,
          isPlaying: false,
          isLoadingTrack: false,
          positionMs: 0,
          durationMs: 0,
          autoplayStartIndex: null,
          isFetchingAutoplay: false,
          error: null,
        });
      },
    };
  });
}
