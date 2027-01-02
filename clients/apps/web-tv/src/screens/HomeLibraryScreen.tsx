import { useCallback, useEffect, useState } from 'react';
import type {
  PlaylistSummary,
  PopularPlaylistItem,
  Track,
  User,
} from '@sonus/shared';
import { Disc3, Heart, Home, Library, LogOut, Music, RefreshCw } from 'lucide-react';
import { tvApiClient, useTvPlayerStore } from '../lib/sonus';
import { focusPreferredOrFirst } from '../lib/spatialNav';

type TvTab = 'home' | 'library';

interface HomeLibraryScreenProps {
  user: User;
  connectStatus: string;
  deviceName: string;
  onPlayQueue: (tracks: Track[], startIndex?: number) => Promise<void>;
  onOpenNowPlaying: () => void;
  onLogout: () => void;
}

export function HomeLibraryScreen({
  user,
  connectStatus,
  deviceName,
  onPlayQueue,
  onOpenNowPlaying,
  onLogout,
}: HomeLibraryScreenProps) {
  const [tab, setTab] = useState<TvTab>('home');
  const [loading, setLoading] = useState(true);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [forYouTracks, setForYouTracks] = useState<Track[]>([]);
  const [myPlaylists, setMyPlaylists] = useState<PlaylistSummary[]>([]);
  const [likedTracks, setLikedTracks] = useState<Track[]>([]);
  const [popularPlaylists, setPopularPlaylists] = useState<PopularPlaylistItem[]>([]);

  const currentTrack = useTvPlayerStore((s) => s.currentTrack);
  const isPlaying = useTvPlayerStore((s) => s.isPlaying);

  const loadContent = useCallback(async () => {
    setLoading(true);
    try {
      const [homeRes, playlistsRes, likesRes, popularRes] = await Promise.all([
        tvApiClient.getHomeRecommendations(20).catch(() => null),
        tvApiClient.listPlaylists().catch(() => [] as PlaylistSummary[]),
        tvApiClient.listLikes(0, 30).catch(() => null),
        tvApiClient.getPopularPlaylists('PL').catch(() => null),
      ]);

      let recommended: Track[] = (homeRes?.items ?? []).map((item) => ({
        ...item.track,
        liked: item.isLiked ?? item.track.liked,
      }));
      if (recommended.length === 0) {
        const catalog = await tvApiClient.listTracks(undefined, 0, 20).catch(() => null);
        recommended = catalog?.items ?? [];
      }

      setForYouTracks(recommended);
      setMyPlaylists(playlistsRes ?? []);
      setLikedTracks((likesRes?.items ?? []).map((item) => ({ ...item.track, liked: true })));

      const flatPopular: PopularPlaylistItem[] = [];
      for (const sec of popularRes?.sections ?? []) {
        for (const pl of sec.playlists ?? []) {
          if (pl.playlistId && !flatPopular.some((p) => p.playlistId === pl.playlistId)) {
            flatPopular.push(pl);
          }
        }
      }
      setPopularPlaylists(flatPopular.slice(0, 18));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadContent();
    const t = window.setTimeout(() => focusPreferredOrFirst(), 150);
    return () => window.clearTimeout(t);
  }, [loadContent]);

  const handlePlayMyPlaylist = async (pl: PlaylistSummary) => {
    setBusyLabel(`Ładowanie playlisty „${pl.name}”…`);
    try {
      const detail = await tvApiClient.getPlaylist(pl.id);
      const tracks = (detail.tracks ?? []).map((item) => item.track);
      if (tracks.length > 0) {
        await onPlayQueue(tracks, 0);
      }
    } finally {
      setBusyLabel(null);
    }
  };

  const handlePlayPopularPlaylist = async (pl: PopularPlaylistItem) => {
    setBusyLabel(`Ładowanie „${pl.title}”…`);
    try {
      const detail = await tvApiClient.getExplorePlaylist(pl.playlistId, 30);
      const tracks: Track[] = (detail.tracks ?? [])
        .filter((item) => Boolean(item.track?.id))
        .map((item) => ({
          ...item.track,
          id: item.sonusId || item.track.id,
          artistBrowseId: item.artistBrowseId ?? item.track.artistBrowseId ?? null,
          albumBrowseId: item.albumBrowseId ?? item.track.albumBrowseId ?? null,
          liked: Boolean(item.isLiked ?? item.track.liked),
        }));
      if (tracks.length > 0) {
        await onPlayQueue(tracks, 0);
      }
    } finally {
      setBusyLabel(null);
    }
  };

  return (
    <div className="tv-shell">
      <aside className="tv-sidebar">
        <div>
          <div className="brand-row" style={{ marginBottom: 24 }}>
            <img src="./icon.png" alt="Sonus" style={{ width: 44, height: 44, borderRadius: 11 }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 21, fontWeight: 800 }}>Sonus TV</div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{user.username}</div>
            </div>
          </div>

          <div className="tv-nav-list">
            <button
              type="button"
              className={`tv-nav-btn ${tab === 'home' ? 'active' : ''}`}
              data-tv-focusable="true"
              data-tv-preferred={tab === 'home' ? 'true' : undefined}
              onClick={() => setTab('home')}
            >
              <Home size={20} /> Start
            </button>

            <button
              type="button"
              className={`tv-nav-btn ${tab === 'library' ? 'active' : ''}`}
              data-tv-focusable="true"
              onClick={() => setTab('library')}
            >
              <Library size={20} /> Biblioteka
            </button>

            {currentTrack && (
              <button
                type="button"
                className="tv-nav-btn now-playing"
                data-tv-focusable="true"
                onClick={onOpenNowPlaying}
              >
                <Disc3 size={20} /> {isPlaying ? 'Teraz gra' : 'Odtwarzacz'}
              </button>
            )}

            <button
              type="button"
              className="tv-nav-btn"
              data-tv-focusable="true"
              onClick={() => void loadContent()}
            >
              <RefreshCw size={18} /> Odśwież
            </button>
          </div>
        </div>

        <div>
          <div className="connect-pill">
            <span
              className="live-dot"
              style={{
                background: connectStatus === 'connected' ? 'var(--online)' : 'var(--text-muted)',
              }}
            />
            <div>
              {connectStatus === 'connected' ? (
                <>
                  <div>Sonus Connect 2.0</div>
                  <strong style={{ color: 'var(--text-primary)' }}>{deviceName}</strong>
                </>
              ) : (
                'Łączenie z Sonus Connect…'
              )}
            </div>
          </div>

          <button
            type="button"
            className="logout-btn"
            data-tv-focusable="true"
            onClick={onLogout}
          >
            <LogOut size={16} /> Wyloguj się
          </button>
        </div>
      </aside>

      <main className="tv-main">
        {busyLabel && (
          <div
            style={{
              background: 'var(--bg-surface)',
              padding: '10px 18px',
              borderRadius: 12,
              marginBottom: 14,
              fontSize: 15,
              fontWeight: 600,
            }}
          >
            {busyLabel}
          </div>
        )}

        {loading ? (
          <div className="tv-boot">Wczytywanie Twojej biblioteki…</div>
        ) : (
          <div className="tv-scroll">
            {tab === 'home' ? (
              <>
                <h2 className="tv-section-title">Dla Ciebie</h2>
                <div className="tv-carousel">
                  {forYouTracks.map((track, idx) => (
                    <button
                      key={track.id}
                      type="button"
                      className="tv-card"
                      data-tv-focusable="true"
                      onClick={() => void onPlayQueue(forYouTracks, idx)}
                    >
                      <div className="tv-card-art">
                        {track.coverUrl ? (
                          <img src={track.coverUrl} alt={track.title} />
                        ) : (
                          <Music size={42} />
                        )}
                      </div>
                      <div className="tv-card-title">{track.title}</div>
                      <div className="tv-card-sub">{track.artist}</div>
                    </button>
                  ))}
                </div>

                {popularPlaylists.length > 0 && (
                  <>
                    <h2 className="tv-section-title spaced">Popularne playlisty</h2>
                    <div className="tv-carousel">
                      {popularPlaylists.map((pl) => (
                        <button
                          key={pl.playlistId}
                          type="button"
                          className="tv-card"
                          data-tv-focusable="true"
                          onClick={() => void handlePlayPopularPlaylist(pl)}
                        >
                          <div className="tv-card-art">
                            {pl.thumbnailUrl ? (
                              <img src={pl.thumbnailUrl} alt={pl.title} />
                            ) : (
                              <Disc3 size={42} />
                            )}
                          </div>
                          <div className="tv-card-title">{pl.title}</div>
                          <div className="tv-card-sub">{pl.author || 'Playlista'}</div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </>
            ) : (
              <>
                <h2 className="tv-section-title">Moje playlisty</h2>
                {myPlaylists.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: 17 }}>Brak własnych playlist.</p>
                ) : (
                  <div className="tv-carousel">
                    {myPlaylists.map((pl) => {
                      const cover = pl.coverUrl || pl.coverUrls?.[0] || null;
                      return (
                        <button
                          key={pl.id}
                          type="button"
                          className="tv-card"
                          data-tv-focusable="true"
                          onClick={() => void handlePlayMyPlaylist(pl)}
                        >
                          <div className="tv-card-art">
                            {cover ? <img src={cover} alt={pl.name} /> : <Music size={42} />}
                          </div>
                          <div className="tv-card-title">{pl.name}</div>
                          <div className="tv-card-sub">
                            {pl.trackCount} {pl.trackCount === 1 ? 'utwór' : 'utworów'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                <h2 className="tv-section-title spaced">Polubione</h2>
                {likedTracks.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: 17 }}>
                    Brak polubionych utworów.
                  </p>
                ) : (
                  <div className="tv-carousel">
                    {likedTracks.map((track, idx) => (
                      <button
                        key={track.id}
                        type="button"
                        className="tv-card"
                        data-tv-focusable="true"
                        onClick={() => void onPlayQueue(likedTracks, idx)}
                      >
                        <div className="tv-card-art">
                          {track.coverUrl ? (
                            <img src={track.coverUrl} alt={track.title} />
                          ) : (
                            <Heart size={40} />
                          )}
                        </div>
                        <div className="tv-card-title">{track.title}</div>
                        <div className="tv-card-sub">{track.artist}</div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {currentTrack && (
          <button
            type="button"
            className="tv-mini-bar"
            data-tv-focusable="true"
            onClick={onOpenNowPlaying}
          >
            {currentTrack.coverUrl ? (
              <img src={currentTrack.coverUrl} alt={currentTrack.title} className="tv-mini-art" />
            ) : (
              <div
                className="tv-mini-art"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <Music size={22} color="var(--accent)" />
              </div>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tv-card-title">{currentTrack.title}</div>
              <div className="tv-card-sub">{currentTrack.artist}</div>
            </div>
            <span style={{ color: 'var(--accent)', fontWeight: 700, fontSize: 15 }}>
              {isPlaying ? 'Odtwarzanie · Pełny ekran →' : 'Pauza · Pełny ekran →'}
            </span>
          </button>
        )}
      </main>
    </div>
  );
}
