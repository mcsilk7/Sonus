import { useCallback, useEffect, useRef, useState } from 'react';
import {
  extractDeviceUserCode,
  type ImportJobResponse,
  type PlaylistSummary,
  type Track,
} from '@sonus/shared';
import { CloudOff } from 'lucide-react';
import { AlbumView } from './components/AlbumView';
import { ArtistView } from './components/ArtistView';
import { AuthScreen } from './components/AuthScreen';
import { CollectionView } from './components/CollectionView';
import { DownloadedView } from './components/DownloadedView';
import { ExplorePlaylistView } from './components/ExplorePlaylistView';
import { ExploreView } from './components/ExploreView';
import { HistoryView } from './components/HistoryView';
import { HomeView } from './components/HomeView';
import { ImportPlaylistModal } from './components/ImportPlaylistModal';
import { LibraryView } from './components/LibraryView';
import { LikedView } from './components/LikedView';
import { LinkTvModal } from './components/LinkTvModal';
import { NowPlayingView } from './components/NowPlayingView';
import { PlayerBar } from './components/PlayerBar';
import { PlaylistView } from './components/PlaylistView';
import { ProfileView } from './components/ProfileView';
import { QueueDrawer } from './components/QueueDrawer';
import { SearchView } from './components/SearchView';
import { SettingsView } from './components/SettingsView';
import { Sidebar, type ActiveView } from './components/Sidebar';
import { useSonusConnect } from './hooks/useSonusConnect';
import {
  apiClient,
  offlineStore,
  probeDesktopConnectivity,
  useAuthStore,
  useOfflineStore,
  usePlayerStore,
} from './lib/sonus';

export function App() {
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isBootstrapping = useAuthStore((s) => s.isBootstrapping);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const logout = useAuthStore((s) => s.logout);

  const syncTrackLiked = usePlayerStore((s) => s.syncTrackLiked);
  const resetPlayer = usePlayerStore((s) => s.reset);

  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);
  const offlineError = useOfflineStore((s) => s.lastError);
  const setManualOfflineMode = useOfflineStore((s) => s.setManualOfflineMode);
  const clearOfflineError = useOfflineStore((s) => s.clearError);
  const pendingHistoryCount = useOfflineStore((s) => s.pendingHistoryEvents.length);

  const isEffectiveOffline = !isOnline || manualOfflineMode;

  const [activeView, setActiveView] = useState<ActiveView>({ type: 'home' });
  const [previousView, setPreviousView] = useState<ActiveView>({ type: 'home' });
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [likedCount, setLikedCount] = useState(0);
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [likedOverrides, setLikedOverrides] = useState<Record<string, boolean>>({});
  const [likesRefreshNonce, setLikesRefreshNonce] = useState(0);
  const [queueOpen, setQueueOpen] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [linkTvOpen, setLinkTvOpen] = useState(false);
  const [linkTvInitialCode, setLinkTvInitialCode] = useState('');
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [activeImportJob, setActiveImportJob] = useState<ImportJobResponse | null>(null);
  const notifiedCompletedJobIdRef = useRef<string | null>(null);

  // Auto-open TV activation modal when launched with ?code=XXX-XXX or sonus:// deep link
  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }
    const handleRawCodeUrl = (raw: string) => {
      const codeMatch = raw.match(/[?&]code=([A-Za-z0-9-]+)/i);
      if (codeMatch && codeMatch[1]) {
        const formatted = extractDeviceUserCode(codeMatch[1]);
        if (formatted.replace('-', '').length === 6) {
          setLinkTvInitialCode(formatted);
          setLinkTvOpen(true);
        }
      }
    };

    handleRawCodeUrl(`${window.location.search}${window.location.hash}`);

    const unsubscribe = window.sonusDesktop?.onDeepLink?.((url) => {
      handleRawCodeUrl(url);
    });
    return () => {
      unsubscribe?.();
    };
  }, [isAuthenticated]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((current) => (current === message ? null : current));
    }, 3000);
  }, []);

  const connect = useSonusConnect(isAuthenticated, user?.id ?? null, showToast);

  const isSonusConnectActive = connect.isRemoteMode;

  // Hydrate offline metadata BEFORE auth bootstrap so cachedUser is available offline
  useEffect(() => {
    void (async () => {
      await offlineStore.getState().hydrate();
      await bootstrap();
      if (offlineStore.getState().isOfflineEffective()) {
        setActiveView({ type: 'downloads' });
      }
    })();
  }, [bootstrap]);

  useEffect(() => {
    if (offlineError) {
      showToast(offlineError);
      clearOfflineError();
    }
  }, [offlineError, clearOfflineError, showToast]);

  const navigateToView = useCallback(
    (next: ActiveView) => {
      setActiveView((curr) => {
        if (next.type === 'player' && curr.type !== 'player') {
          setPreviousView(curr);
        }
        return next;
      });
    },
    []
  );

  const togglePlayerView = useCallback(() => {
    setActiveView((curr) => {
      if (curr.type === 'player') {
        return previousView.type === 'player' ? { type: 'home' } : previousView;
      }
      setPreviousView(curr);
      return { type: 'player' };
    });
  }, [previousView]);

  const handleToggleOfflineMode = useCallback(async () => {
    const next = !manualOfflineMode;
    if (next && isSonusConnectActive) {
      showToast(
        'Tryb Offline jest niedostępny, gdy aktywne jest połączenie Sonus Connect lub odtwarzanie na TV.'
      );
      return;
    }
    await setManualOfflineMode(next);
    if (next) {
      setActiveView({ type: 'downloads' });
      showToast('Włączono Tryb Offline');
    } else {
      showToast('Wyłączono Tryb Offline — przywrócono tryb online');
    }
  }, [isSonusConnectActive, manualOfflineMode, setManualOfflineMode, showToast]);

  const loadPlaylists = useCallback(async () => {
    try {
      const list = await apiClient.listPlaylists();
      setPlaylists(list);
    } catch {
      // Handled gracefully if session expires
    }
  }, []);

  const loadLikedCount = useCallback(async () => {
    try {
      const likesPage = await apiClient.listLikes(0, 1);
      setLikedCount(likesPage.totalElements);
    } catch {
      // Ignore if session expires
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated && !isEffectiveOffline) {
      void loadPlaylists();
      void loadLikedCount();
    } else if (!isAuthenticated) {
      setPlaylists([]);
      setLikedCount(0);
      setSearchResults([]);
      setLikedOverrides({});
    }
  }, [isAuthenticated, isEffectiveOffline, loadPlaylists, loadLikedCount]);

  useEffect(() => {
    const onPlaylistsChanged = () => {
      void loadPlaylists();
    };
    window.addEventListener('sonus:playlists-changed', onPlaylistsChanged);
    return () => {
      window.removeEventListener('sonus:playlists-changed', onPlaylistsChanged);
    };
  }, [loadPlaylists]);

  const applyImportJobUpdate = useCallback(
    (job: ImportJobResponse) => {
      setActiveImportJob(job);
      if (job.status === 'COMPLETED' && notifiedCompletedJobIdRef.current !== job.jobId) {
        notifiedCompletedJobIdRef.current = job.jobId;
        void loadPlaylists();
        showToast(
          `Zaimportowano playlistę „${job.playlistName}” (${job.matchedCount}/${job.totalCount} utworów)`
        );
      } else if (job.status === 'FAILED' && notifiedCompletedJobIdRef.current !== job.jobId) {
        notifiedCompletedJobIdRef.current = job.jobId;
        showToast(job.errorMessage || 'Import playlisty nie powiódł się');
      }
    },
    [loadPlaylists, showToast]
  );

  // Resume any in-progress import job on launch
  useEffect(() => {
    if (!isAuthenticated || isEffectiveOffline) {
      if (!isAuthenticated) {
        setActiveImportJob(null);
      }
      return;
    }
    let cancelled = false;
    void apiClient
      .getRecentImports()
      .then((jobs) => {
        if (cancelled) return;
        const inProgress = jobs.find(
          (j) => j.status === 'QUEUED' || j.status === 'PROCESSING'
        );
        if (inProgress) {
          setActiveImportJob(inProgress);
        }
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isEffectiveOffline]);

  // Listen to real-time STOMP /user/queue/imports updates
  useEffect(() => {
    const onImportEvent = (event: Event) => {
      const detail = (event as CustomEvent<ImportJobResponse>).detail;
      if (!detail || !detail.jobId) return;
      setActiveImportJob((prev) => {
        if (prev && prev.jobId !== detail.jobId && (prev.status === 'QUEUED' || prev.status === 'PROCESSING')) {
          return prev;
        }
        return detail;
      });
      if (detail.status === 'COMPLETED' || detail.status === 'FAILED') {
        applyImportJobUpdate(detail);
      }
    };
    window.addEventListener('sonus:import-update', onImportEvent);
    return () => window.removeEventListener('sonus:import-update', onImportEvent);
  }, [applyImportJobUpdate]);

  // Poll every 2s while an import job is QUEUED or PROCESSING (works even without STOMP)
  useEffect(() => {
    if (
      !isAuthenticated ||
      isEffectiveOffline ||
      !activeImportJob ||
      (activeImportJob.status !== 'QUEUED' && activeImportJob.status !== 'PROCESSING')
    ) {
      return;
    }
    let active = true;
    const jobId = activeImportJob.jobId;
    const timer = window.setInterval(() => {
      void apiClient
        .getImportJob(jobId)
        .then((fresh) => {
          if (active) {
            applyImportJobUpdate(fresh);
          }
        })
        .catch(() => {
          // Retry on next tick
        });
    }, 2000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [
    isAuthenticated,
    isEffectiveOffline,
    activeImportJob?.jobId,
    activeImportJob?.status,
    applyImportJobUpdate,
  ]);

  const handleToggleLike = useCallback(
    async (track: Track) => {
      const nextLiked = !track.liked;
      setLikedOverrides((prev) => ({ ...prev, [track.id]: nextLiked }));
      setSearchResults((prev) =>
        prev.map((item) => (item.id === track.id ? { ...item, liked: nextLiked } : item))
      );
      setLikedCount((count) => Math.max(0, count + (nextLiked ? 1 : -1)));
      syncTrackLiked(track.id, nextLiked);

      try {
        if (nextLiked) {
          await apiClient.likeTrack(track.id);
        } else {
          await apiClient.unlikeTrack(track.id);
        }
        setLikesRefreshNonce((n) => n + 1);
      } catch (err) {
        setLikedOverrides((prev) => ({ ...prev, [track.id]: !nextLiked }));
        setSearchResults((prev) =>
          prev.map((item) => (item.id === track.id ? { ...item, liked: !nextLiked } : item))
        );
        setLikedCount((count) => Math.max(0, count + (nextLiked ? -1 : 1)));
        syncTrackLiked(track.id, !nextLiked);
        showToast(err instanceof Error ? err.message : 'Nie udało się zmienić polubienia');
      }
    },
    [syncTrackLiked, showToast]
  );

  const handleCreatePlaylist = useCallback(
    async (name: string, description: string) => {
      const created = await apiClient.createPlaylist({
        name,
        description: description || undefined,
        isPublic: false,
      });
      await loadPlaylists();
      setActiveView({ type: 'playlist', playlistId: created.id });
      showToast(`Utworzono playlistę „${created.name}”`);
    },
    [loadPlaylists, showToast]
  );

  const handleDeletePlaylist = useCallback(
    async (playlistId: string) => {
      await apiClient.deletePlaylist(playlistId);
      await loadPlaylists();
      setActiveView({ type: 'library' });
      showToast('Playlista została usunięta');
    },
    [loadPlaylists, showToast]
  );

  const handleAddToPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      try {
        await apiClient.addTrackToPlaylist(playlistId, trackId);
        await loadPlaylists();
        const target = playlists.find((p) => p.id === playlistId);
        showToast(`Dodano utwór do playlisty${target ? ` „${target.name}”` : ''}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Nie udało się dodać utworu do playlisty');
      }
    },
    [loadPlaylists, playlists, showToast]
  );

  const handleLogout = useCallback(async () => {
    resetPlayer();
    await logout();
  }, [logout, resetPlayer]);

  if (isBootstrapping) {
    return (
      <div className="auth-page">
        <div className="empty-state">Ładowanie sesji Sonus...</div>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return <AuthScreen />;
  }

  return (
    <div className="app-shell">
      {toast && <div className="toast-banner">{toast}</div>}

      <div className="app-body">
        <Sidebar
          user={user}
          activeView={activeView}
          playlists={playlists}
          isSonusConnectActive={isSonusConnectActive}
          onSelectView={navigateToView}
          onCreatePlaylist={handleCreatePlaylist}
          onOpenImportModal={() => setImportModalOpen(true)}
          onToggleOfflineMode={handleToggleOfflineMode}
          onLogout={handleLogout}
        />

        <main className="main-content">
          {isEffectiveOffline && (
            <div className="offline-banner">
              <div className="offline-banner-left">
                <CloudOff size={15} />
                <span>
                  <strong>Tryb Offline</strong> —{' '}
                  {!isOnline
                    ? 'brak połączenia z internetem.'
                    : 'włączony ręcznie.'}{' '}
                  Odtwarzane są wyłącznie pobrane utwory
                  {pendingHistoryCount > 0
                    ? ` · ${pendingHistoryCount} odsłuchań czeka na synchronizację`
                    : ''}
                  .
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {activeView.type !== 'downloads' && (
                  <button
                    type="button"
                    className="connect-disconnect-btn"
                    onClick={() => setActiveView({ type: 'downloads' })}
                  >
                    Pobrane
                  </button>
                )}
                {!isOnline && (
                  <button
                    type="button"
                    className="connect-disconnect-btn"
                    onClick={() => {
                      void probeDesktopConnectivity().then((ok) => {
                        if (ok) {
                          showToast('Połączono z serwerem Sonus');
                          void bootstrap();
                        } else {
                          showToast('Nie udało się połączyć z serwerem — sprawdź sieć');
                        }
                      });
                    }}
                  >
                    Połącz ponownie
                  </button>
                )}
                {manualOfflineMode && isOnline && (
                  <button
                    type="button"
                    className="connect-disconnect-btn"
                    onClick={() => void handleToggleOfflineMode()}
                  >
                    Wróć online
                  </button>
                )}
              </div>
            </div>
          )}

          {activeView.type === 'home' && (
            <HomeView
              user={user}
              playlists={playlists}
              likedCount={likedCount}
              likedOverrides={likedOverrides}
              onSelectView={setActiveView}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
            />
          )}

          {activeView.type === 'explore' && (
            <ExploreView
              playlists={playlists}
              likedOverrides={likedOverrides}
              onSelectView={navigateToView}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
              onPlaylistSaved={loadPlaylists}
              onNotify={showToast}
            />
          )}

          {activeView.type === 'explore-playlist' && (
            <ExplorePlaylistView
              playlistId={activeView.playlistId}
              titleHint={activeView.titleHint}
              playlists={playlists}
              likedOverrides={likedOverrides}
              onSelectView={navigateToView}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
              onPlaylistSaved={async () => {
                await loadPlaylists();
              }}
              onNotify={showToast}
            />
          )}

          {activeView.type === 'artist' && (
            <ArtistView
              browseId={activeView.browseId}
              playlists={playlists}
              likedOverrides={likedOverrides}
              onSelectView={navigateToView}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
              onNotify={showToast}
            />
          )}

          {activeView.type === 'album' && (
            <AlbumView
              browseId={activeView.browseId}
              playlists={playlists}
              likedOverrides={likedOverrides}
              onSelectView={navigateToView}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
              onNotify={showToast}
            />
          )}

          {activeView.type === 'player' && (
            <NowPlayingView
              initialTab={activeView.tab ?? 'queue'}
              activeConnectDevice={connect.activeDevice}
              isRemoteMode={connect.isRemoteMode}
              remotePlaybackState={connect.remotePlaybackState}
              onBack={togglePlayerView}
              onToggleLike={handleToggleLike}
              onReclaimToThisDevice={connect.reclaimToThisDevice}
              onSendRemoteCommand={connect.sendRemoteCommand}
              onGoToLibrary={() => navigateToView({ type: 'library' })}
              onOpenArtist={(browseId) => navigateToView({ type: 'artist', browseId })}
              onOpenAlbum={(browseId) => navigateToView({ type: 'album', browseId })}
            />
          )}

          {activeView.type === 'downloads' && (
            <DownloadedView
              playlists={playlists}
              onSelectView={setActiveView}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
            />
          )}

          {activeView.type === 'settings' && (
            <SettingsView
              isSonusConnectActive={isSonusConnectActive}
              onNotify={showToast}
              onOpenLinkTv={() => {
                setLinkTvInitialCode('');
                setLinkTvOpen(true);
              }}
            />
          )}

          {activeView.type === 'profile' && (
            <ProfileView
              user={user}
              playlists={playlists}
              likedCount={likedCount}
              onSelectView={navigateToView}
              onLogout={handleLogout}
            />
          )}

          {activeView.type === 'search' && (
            <SearchView
              initialQuery={activeView.initialQuery}
              playlists={playlists}
              results={searchResults}
              setResults={setSearchResults}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
              onOpenArtist={(browseId) => navigateToView({ type: 'artist', browseId })}
              onOpenAlbum={(browseId) => navigateToView({ type: 'album', browseId })}
            />
          )}

          {activeView.type === 'library' && (
            <LibraryView
              playlists={playlists}
              likedCount={likedCount}
              likedOverrides={likedOverrides}
              isOffline={isEffectiveOffline}
              activeImportJob={activeImportJob}
              onSelectView={setActiveView}
              onOpenImportModal={() => setImportModalOpen(true)}
            />
          )}

          {activeView.type === 'likes' && (
            <LikedView
              playlists={playlists}
              refreshNonce={likesRefreshNonce}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
            />
          )}

          {activeView.type === 'history' && (
            <HistoryView
              playlists={playlists}
              likedOverrides={likedOverrides}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
            />
          )}

          {activeView.type === 'playlist' && (
            <PlaylistView
              playlistId={activeView.playlistId}
              playlists={playlists}
              likedOverrides={likedOverrides}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
              onDeletePlaylist={handleDeletePlaylist}
              onPlaylistMutated={loadPlaylists}
            />
          )}

          {activeView.type === 'collection' && (
            <CollectionView
              kind={activeView.kind}
              title={activeView.title}
              subtitle={activeView.subtitle}
              tracks={activeView.tracks}
              playlists={playlists}
              likedOverrides={likedOverrides}
              onBack={() => setActiveView({ type: 'library' })}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
            />
          )}
        </main>

        {queueOpen && activeView.type !== 'player' && (
          <QueueDrawer onClose={() => setQueueOpen(false)} />
        )}
      </div>

      <PlayerBar
        queueOpen={queueOpen}
        isPlayerExpanded={activeView.type === 'player'}
        onTogglePlayerExpanded={togglePlayerView}
        onOpenLyrics={() => navigateToView({ type: 'player', tab: 'lyrics' })}
        onOpenArtist={(browseId) => navigateToView({ type: 'artist', browseId })}
        onToggleQueue={() => setQueueOpen((prev) => !prev)}
        onToggleLike={handleToggleLike}
        connectDevices={connect.devices}
        activeConnectDevice={connect.activeDevice}
        isRemoteMode={connect.isRemoteMode}
        remotePlaybackState={connect.remotePlaybackState}
        onSelectDevice={connect.selectDevice}
        onRefreshDevices={connect.refreshDevices}
        onSendRemoteCommand={connect.sendRemoteCommand}
        onReclaimToThisDevice={connect.reclaimToThisDevice}
        onLocalSeek={connect.publishLocalSeek}
      />

      <LinkTvModal
        open={linkTvOpen}
        initialCode={linkTvInitialCode}
        onClose={() => {
          setLinkTvOpen(false);
          setLinkTvInitialCode('');
        }}
        onApproved={(code) => {
          showToast(`Telewizor połączony (kod ${code})`);
          void connect.refreshDevices();
        }}
      />

      <ImportPlaylistModal
        open={importModalOpen}
        playlists={playlists}
        activeJob={activeImportJob}
        onClose={() => setImportModalOpen(false)}
        onJobStarted={(job) => {
          notifiedCompletedJobIdRef.current = null;
          setActiveImportJob(job);
        }}
        onClearActiveJob={() => {
          notifiedCompletedJobIdRef.current = null;
          setActiveImportJob(null);
        }}
        onOpenPlaylist={(playlistId) => {
          void loadPlaylists();
          navigateToView({ type: 'playlist', playlistId });
        }}
        onSearchManual={(searchQuery) => {
          navigateToView({ type: 'search', initialQuery: searchQuery });
        }}
      />
    </div>
  );
}
