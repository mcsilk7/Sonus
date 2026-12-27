import { useCallback, useEffect, useState } from 'react';
import type { PlaylistSummary, Track } from '@sonus/shared';
import { AuthScreen } from './components/AuthScreen';
import { CollectionView } from './components/CollectionView';
import { HistoryView } from './components/HistoryView';
import { HomeView } from './components/HomeView';
import { LibraryView } from './components/LibraryView';
import { LikedView } from './components/LikedView';
import { PlayerBar } from './components/PlayerBar';
import { PlaylistView } from './components/PlaylistView';
import { QueueDrawer } from './components/QueueDrawer';
import { SearchView } from './components/SearchView';
import { Sidebar, type ActiveView } from './components/Sidebar';
import { useSonusConnectReceiver } from './hooks/useSonusConnectReceiver';
import { apiClient, useAuthStore, usePlayerStore } from './lib/sonus';

export function App() {
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isBootstrapping = useAuthStore((s) => s.isBootstrapping);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const logout = useAuthStore((s) => s.logout);

  const syncTrackLiked = usePlayerStore((s) => s.syncTrackLiked);
  const resetPlayer = usePlayerStore((s) => s.reset);

  const [activeView, setActiveView] = useState<ActiveView>({ type: 'home' });
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [likedCount, setLikedCount] = useState(0);
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [likedOverrides, setLikedOverrides] = useState<Record<string, boolean>>({});
  const [likesRefreshNonce, setLikesRefreshNonce] = useState(0);
  const [queueOpen, setQueueOpen] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((current) => (current === message ? null : current));
    }, 3000);
  }, []);

  const connectReceiver = useSonusConnectReceiver(
    isAuthenticated,
    user?.id ?? null,
    showToast
  );

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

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
    if (isAuthenticated) {
      void loadPlaylists();
      void loadLikedCount();
    } else {
      setPlaylists([]);
      setLikedCount(0);
      setSearchResults([]);
      setLikedOverrides({});
    }
  }, [isAuthenticated, loadPlaylists, loadLikedCount]);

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
          onSelectView={setActiveView}
          onCreatePlaylist={handleCreatePlaylist}
          onLogout={handleLogout}
        />

        <main className="main-content">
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

          {activeView.type === 'search' && (
            <SearchView
              initialQuery={activeView.initialQuery}
              playlists={playlists}
              results={searchResults}
              setResults={setSearchResults}
              onToggleLike={handleToggleLike}
              onAddToPlaylist={handleAddToPlaylist}
            />
          )}

          {activeView.type === 'library' && (
            <LibraryView
              playlists={playlists}
              likedCount={likedCount}
              likedOverrides={likedOverrides}
              onSelectView={setActiveView}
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

        {queueOpen && <QueueDrawer onClose={() => setQueueOpen(false)} />}
      </div>

      <PlayerBar
        queueOpen={queueOpen}
        onToggleQueue={() => setQueueOpen((prev) => !prev)}
        onToggleLike={handleToggleLike}
        connectAvailable={connectReceiver.isAvailable}
        connectStatus={connectReceiver.status}
        activeCastDevice={connectReceiver.activeCastDevice}
        isPlayingOnPhone={connectReceiver.isPlayingOnPhone}
        phonePlaybackState={connectReceiver.phonePlaybackState}
        onSetDiscoverable={connectReceiver.setDiscoverable}
        onDisconnectController={connectReceiver.disconnectController}
        onRefreshDevices={connectReceiver.refreshDevices}
        onCastToDevice={connectReceiver.castToDevice}
        onCastPause={connectReceiver.castPause}
        onCastResume={connectReceiver.castResume}
        onCastSeek={connectReceiver.castSeek}
        onCastSetVolume={connectReceiver.castSetVolume}
        onStopCasting={connectReceiver.stopCasting}
        onHandoffToPhone={connectReceiver.handoffToPhone}
        onReclaimFromPhone={connectReceiver.reclaimFromPhone}
        onSendPhoneCommand={connectReceiver.sendPhoneCommand}
      />
    </div>
  );
}
