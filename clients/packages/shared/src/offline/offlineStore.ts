import { createStore, type StoreApi } from 'zustand/vanilla';
import type { SonusApiClient } from '../api/client';
import type { OfflineHistoryEntry, PlaylistDetail, Track, User } from '../types';
import {
  createPlaylistRecordFromDetail,
  type DownloadedPlaylistRecord,
  type DownloadedTrackRecord,
  type DownloadTaskState,
  type OfflineMetadataSnapshot,
  type OfflinePlatformAdapter,
  type PendingHistoryEvent,
  type StorageUsageInfo,
} from './adapter';

export const MAX_CONCURRENT_DOWNLOADS = 2;
const HISTORY_SYNC_BATCH_SIZE = 200;

export interface OfflineState {
  isHydrated: boolean;
  isOnline: boolean;
  manualOfflineMode: boolean;
  cachedUser: User | null;
  downloadedTracks: Record<string, DownloadedTrackRecord>;
  downloadedPlaylists: Record<string, DownloadedPlaylistRecord>;
  downloadQueue: Record<string, DownloadTaskState>;
  pendingHistoryEvents: PendingHistoryEvent[];
  storageUsage: StorageUsageInfo;
  isSyncingHistory: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;

  hydrate: () => Promise<void>;
  setOnline: (online: boolean) => void;
  setManualOfflineMode: (enabled: boolean) => Promise<void>;
  isOfflineEffective: () => boolean;
  setCachedUser: (user: User | null) => Promise<void>;

  isTrackDownloaded: (trackId: string) => boolean;
  getTrackLocalUri: (trackId: string) => Promise<string | null>;
  getTrackLocalCoverUri: (trackId: string) => string | null;

  downloadTrack: (track: Track) => Promise<void>;
  downloadPlaylist: (playlist: PlaylistDetail) => Promise<void>;
  cancelDownload: (trackId: string) => Promise<void>;
  removeDownloadedTrack: (trackId: string) => Promise<void>;
  removeDownloadedPlaylist: (playlistId: string, deleteTracks?: boolean) => Promise<void>;
  clearAllDownloads: () => Promise<void>;
  refreshStorageUsage: () => Promise<void>;

  enqueueHistoryEvent: (entry: OfflineHistoryEntry) => Promise<void>;
  syncPendingHistory: () => Promise<number>;
  clearError: () => void;
}

export interface CreateOfflineStoreOptions {
  apiClient: SonusApiClient;
  adapter: OfflinePlatformAdapter;
  initialOnline?: boolean;
}

function buildSnapshot(state: OfflineState): OfflineMetadataSnapshot {
  return {
    version: 1,
    manualOfflineMode: state.manualOfflineMode,
    cachedUser: state.cachedUser,
    downloadedTracks: state.downloadedTracks,
    downloadedPlaylists: state.downloadedPlaylists,
    pendingHistoryEvents: state.pendingHistoryEvents,
  };
}

function makeEventId(): string {
  return `hist-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createOfflineStore(
  options: CreateOfflineStoreOptions
): StoreApi<OfflineState> {
  const { apiClient, adapter } = options;

  let activeDownloads = 0;
  const queuedOrder: string[] = [];
  const cancelledIds = new Set<string>();
  let syncInFlight: Promise<number> | null = null;

  return createStore<OfflineState>((set, get) => {
    const persist = async (): Promise<void> => {
      try {
        await adapter.saveMetadata(buildSnapshot(get()));
      } catch {
        // Non-fatal persistence error
      }
    };

    const refreshStorageUsage = async (): Promise<void> => {
      try {
        const usage = await adapter.getStorageUsage();
        set({ storageUsage: usage });
      } catch {
        // Ignore storage read errors
      }
    };

    const runSingleDownload = async (trackId: string): Promise<void> => {
      const task = get().downloadQueue[trackId];
      if (!task) {
        return;
      }

      if (cancelledIds.has(trackId)) {
        cancelledIds.delete(trackId);
        return;
      }

      set((state) => {
        const existing = state.downloadQueue[trackId];
        if (!existing) {
          return state;
        }
        return {
          downloadQueue: {
            ...state.downloadQueue,
            [trackId]: {
              ...existing,
              status: 'downloading',
              error: null,
            },
          },
        };
      });

      try {
        const downloadMeta = await apiClient.resolveDownload(trackId);
        if (cancelledIds.has(trackId)) {
          cancelledIds.delete(trackId);
          return;
        }

        const resolvedUrl = apiClient.resolveDownloadSourceUrl(downloadMeta);
        const result = await adapter.downloadFile({
          trackId,
          url: resolvedUrl,
          mimeType: downloadMeta.mimeType,
          suggestedFileName: downloadMeta.suggestedFileName,
          coverUrl: downloadMeta.coverUrl ?? task.track.coverUrl,
          onProgress: (info) => {
            set((state) => {
              const current = state.downloadQueue[trackId];
              if (!current || current.status !== 'downloading') {
                return state;
              }
              return {
                downloadQueue: {
                  ...state.downloadQueue,
                  [trackId]: {
                    ...current,
                    progress: Math.min(100, Math.max(0, Math.round(info.progress))),
                    bytesDownloaded: info.bytesDownloaded,
                    totalBytes: info.totalBytes ?? downloadMeta.fileSizeBytes ?? null,
                  },
                },
              };
            });
          },
        });

        if (cancelledIds.has(trackId)) {
          cancelledIds.delete(trackId);
          await adapter.deleteFile(trackId).catch(() => {});
          return;
        }

        const record: DownloadedTrackRecord = {
          track: {
            ...task.track,
            cached: true,
          },
          localUri: result.localUri,
          localCoverUri: result.localCoverUri,
          fileSizeBytes: result.fileSizeBytes || downloadMeta.fileSizeBytes || 0,
          coverSizeBytes: result.coverSizeBytes || 0,
          mimeType: result.mimeType ?? downloadMeta.mimeType,
          downloadedAt: new Date().toISOString(),
        };

        set((state) => {
          const nextQueue = { ...state.downloadQueue };
          delete nextQueue[trackId];
          return {
            downloadedTracks: {
              ...state.downloadedTracks,
              [trackId]: record,
            },
            downloadQueue: nextQueue,
            lastError: null,
          };
        });

        await persist();
        await refreshStorageUsage();
      } catch (err) {
        if (cancelledIds.has(trackId)) {
          cancelledIds.delete(trackId);
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Nie udało się pobrać utworu';
        set((state) => {
          const current = state.downloadQueue[trackId];
          if (!current) {
            return { lastError: message };
          }
          return {
            downloadQueue: {
              ...state.downloadQueue,
              [trackId]: {
                ...current,
                status: 'failed',
                error: message,
              },
            },
            lastError: message,
          };
        });
      }
    };

    const pumpQueue = (): void => {
      while (activeDownloads < MAX_CONCURRENT_DOWNLOADS && queuedOrder.length > 0) {
        const nextId = queuedOrder.shift();
        if (!nextId) {
          continue;
        }
        const task = get().downloadQueue[nextId];
        if (!task || task.status !== 'queued') {
          continue;
        }
        activeDownloads += 1;
        void runSingleDownload(nextId).finally(() => {
          activeDownloads = Math.max(0, activeDownloads - 1);
          pumpQueue();
        });
      }
    };

    const syncPendingHistory = async (): Promise<number> => {
      if (syncInFlight) {
        return syncInFlight;
      }

      const initial = get();
      if (!initial.isOnline || initial.manualOfflineMode) {
        return 0;
      }
      if (initial.pendingHistoryEvents.length === 0) {
        return 0;
      }

      syncInFlight = (async () => {
        set({ isSyncingHistory: true });
        let totalSynced = 0;

        try {
          while (true) {
            const state = get();
            if (!state.isOnline || state.manualOfflineMode) {
              break;
            }
            const batch = state.pendingHistoryEvents.slice(0, HISTORY_SYNC_BATCH_SIZE);
            if (batch.length === 0) {
              break;
            }

            const batchIds = new Set(batch.map((e) => e.id));
            await apiClient.syncOfflineHistory({
              entries: batch.map((e) => ({
                trackId: e.trackId,
                listenedMs: e.listenedMs,
                completed: e.completed,
                skipped: e.skipped,
                playedAt: e.playedAt,
              })),
            });

            totalSynced += batch.length;
            set((curr) => ({
              pendingHistoryEvents: curr.pendingHistoryEvents.filter(
                (item) => !batchIds.has(item.id)
              ),
              lastSyncedAt: new Date().toISOString(),
            }));
            await persist();
          }
          return totalSynced;
        } catch {
          // Keep unsynced events in queue for next connectivity restore
          return totalSynced;
        } finally {
          set({ isSyncingHistory: false });
          syncInFlight = null;
        }
      })();

      return syncInFlight;
    };

    return {
      isHydrated: false,
      isOnline: options.initialOnline ?? true,
      manualOfflineMode: false,
      cachedUser: null,
      downloadedTracks: {},
      downloadedPlaylists: {},
      downloadQueue: {},
      pendingHistoryEvents: [],
      storageUsage: {
        totalBytes: 0,
        audioBytes: 0,
        coverBytes: 0,
        trackCount: 0,
      },
      isSyncingHistory: false,
      lastSyncedAt: null,
      lastError: null,

      hydrate: async () => {
        try {
          const snapshot = await adapter.loadMetadata();
          if (snapshot) {
            set({
              manualOfflineMode: Boolean(snapshot.manualOfflineMode),
              cachedUser: snapshot.cachedUser ?? null,
              downloadedTracks: snapshot.downloadedTracks ?? {},
              downloadedPlaylists: snapshot.downloadedPlaylists ?? {},
              pendingHistoryEvents: Array.isArray(snapshot.pendingHistoryEvents)
                ? snapshot.pendingHistoryEvents
                : [],
              isHydrated: true,
            });
          } else {
            set({ isHydrated: true });
          }
        } catch {
          set({ isHydrated: true });
        }
        await refreshStorageUsage();
        const state = get();
        if (state.isOnline && !state.manualOfflineMode && state.pendingHistoryEvents.length > 0) {
          void syncPendingHistory();
        }
      },

      setOnline: (online: boolean) => {
        const prev = get().isOnline;
        set({ isOnline: online });
        if (online && !prev && !get().manualOfflineMode) {
          void syncPendingHistory();
        }
      },

      setManualOfflineMode: async (enabled: boolean) => {
        set({ manualOfflineMode: enabled });
        await persist();
        if (!enabled && get().isOnline) {
          void syncPendingHistory();
        }
      },

      isOfflineEffective: () => {
        const s = get();
        return !s.isOnline || s.manualOfflineMode;
      },

      setCachedUser: async (user: User | null) => {
        set({ cachedUser: user });
        await persist();
      },

      isTrackDownloaded: (trackId: string) => Boolean(get().downloadedTracks[trackId]),

      getTrackLocalUri: async (trackId: string) => {
        const record = get().downloadedTracks[trackId];
        if (!record) {
          return null;
        }
        const verified = await adapter.getLocalUri(trackId);
        if (verified) {
          return verified;
        }
        // File was removed externally -> clean up stale metadata entry
        set((state) => {
          const next = { ...state.downloadedTracks };
          delete next[trackId];
          return { downloadedTracks: next };
        });
        await persist();
        await refreshStorageUsage();
        return null;
      },

      getTrackLocalCoverUri: (trackId: string) =>
        get().downloadedTracks[trackId]?.localCoverUri ?? null,

      downloadTrack: async (track: Track) => {
        const state = get();
        if (state.isOfflineEffective()) {
          set({
            lastError: 'Pobieranie wymaga połączenia z internetem (wyłącz Tryb Offline).',
          });
          return;
        }
        if (state.downloadedTracks[track.id]) {
          return;
        }
        const existingTask = state.downloadQueue[track.id];
        if (existingTask && (existingTask.status === 'queued' || existingTask.status === 'downloading')) {
          return;
        }

        cancelledIds.delete(track.id);
        set((curr) => ({
          downloadQueue: {
            ...curr.downloadQueue,
            [track.id]: {
              trackId: track.id,
              track,
              status: 'queued',
              progress: 0,
              bytesDownloaded: 0,
              totalBytes: null,
              error: null,
            },
          },
          lastError: null,
        }));

        if (!queuedOrder.includes(track.id)) {
          queuedOrder.push(track.id);
        }
        pumpQueue();
      },

      downloadPlaylist: async (playlist: PlaylistDetail) => {
        const state = get();
        if (state.isOfflineEffective()) {
          set({
            lastError: 'Pobieranie playlisty wymaga połączenia z internetem.',
          });
          return;
        }

        const record = createPlaylistRecordFromDetail(playlist);
        set((curr) => ({
          downloadedPlaylists: {
            ...curr.downloadedPlaylists,
            [playlist.id]: record,
          },
        }));
        await persist();

        for (const item of playlist.tracks) {
          await get().downloadTrack(item.track);
        }
      },

      cancelDownload: async (trackId: string) => {
        cancelledIds.add(trackId);
        const idx = queuedOrder.indexOf(trackId);
        if (idx >= 0) {
          queuedOrder.splice(idx, 1);
        }
        await adapter.cancelDownload?.(trackId).catch(() => {});
        set((state) => {
          const nextQueue = { ...state.downloadQueue };
          delete nextQueue[trackId];
          return { downloadQueue: nextQueue };
        });
      },

      removeDownloadedTrack: async (trackId: string) => {
        await adapter.deleteFile(trackId).catch(() => {});
        set((state) => {
          const nextTracks = { ...state.downloadedTracks };
          delete nextTracks[trackId];
          return { downloadedTracks: nextTracks };
        });
        await persist();
        await refreshStorageUsage();
      },

      removeDownloadedPlaylist: async (playlistId: string, deleteTracks = false) => {
        const playlist = get().downloadedPlaylists[playlistId];
        set((state) => {
          const nextPlaylists = { ...state.downloadedPlaylists };
          delete nextPlaylists[playlistId];
          return { downloadedPlaylists: nextPlaylists };
        });

        if (deleteTracks && playlist) {
          const otherPlaylistTrackIds = new Set<string>();
          for (const pl of Object.values(get().downloadedPlaylists)) {
            for (const tid of pl.trackIds) {
              otherPlaylistTrackIds.add(tid);
            }
          }
          for (const tid of playlist.trackIds) {
            if (!otherPlaylistTrackIds.has(tid)) {
              await adapter.deleteFile(tid).catch(() => {});
              set((state) => {
                const nextTracks = { ...state.downloadedTracks };
                delete nextTracks[tid];
                return { downloadedTracks: nextTracks };
              });
            }
          }
        }

        await persist();
        await refreshStorageUsage();
      },

      clearAllDownloads: async () => {
        for (const trackId of Object.keys(get().downloadQueue)) {
          cancelledIds.add(trackId);
          await adapter.cancelDownload?.(trackId).catch(() => {});
        }
        queuedOrder.length = 0;

        if (adapter.clearAll) {
          await adapter.clearAll();
        } else {
          for (const trackId of Object.keys(get().downloadedTracks)) {
            await adapter.deleteFile(trackId).catch(() => {});
          }
        }

        set({
          downloadedTracks: {},
          downloadedPlaylists: {},
          downloadQueue: {},
          lastError: null,
        });
        await persist();
        await refreshStorageUsage();
      },

      refreshStorageUsage,

      enqueueHistoryEvent: async (entry: OfflineHistoryEntry) => {
        const event: PendingHistoryEvent = {
          ...entry,
          id: makeEventId(),
          listenedMs: Math.max(0, Math.round(entry.listenedMs)),
          playedAt: entry.playedAt || new Date().toISOString(),
        };
        set((state) => ({
          pendingHistoryEvents: [...state.pendingHistoryEvents, event],
        }));
        await persist();

        const current = get();
        if (current.isOnline && !current.manualOfflineMode) {
          void syncPendingHistory();
        }
      },

      syncPendingHistory,

      clearError: () => set({ lastError: null }),
    };
  });
}
