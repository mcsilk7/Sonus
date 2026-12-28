import { useEffect, useState } from 'react';
import {
  unwrapEnrichedTrack,
  type ExploreChartsResponse,
  type MoodCategoriesResponse,
  type MoodItem,
  type MoodPlaylistItem,
  type PlaylistSummary,
  type Track,
} from '@sonus/shared';
import { Compass, Flame, Globe, Music, Play, Sparkles } from 'lucide-react';
import { apiClient, useOfflineStore, usePlayerStore } from '../lib/sonus';
import type { ActiveView } from './Sidebar';
import { TrackRow } from './TrackRow';

const MOOD_COLORS = [
  '#3A2416',
  '#243A2C',
  '#2A2440',
  '#1F3A3A',
  '#3A1F30',
  '#2E2E1F',
  '#33231D',
  '#1F2D3D',
];

interface ExploreViewProps {
  playlists: PlaylistSummary[];
  likedOverrides: Record<string, boolean>;
  onSelectView: (view: ActiveView) => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  onNotify: (message: string) => void;
}

export function ExploreView({
  playlists,
  likedOverrides,
  onSelectView,
  onToggleLike,
  onAddToPlaylist,
  onNotify,
}: ExploreViewProps) {
  const [country, setCountry] = useState<'PL' | 'ZZ'>('PL');
  const [charts, setCharts] = useState<ExploreChartsResponse | null>(null);
  const [moods, setMoods] = useState<MoodCategoriesResponse | null>(null);
  const [selectedMood, setSelectedMood] = useState<MoodItem | null>(null);
  const [moodPlaylists, setMoodPlaylists] = useState<MoodPlaylistItem[]>([]);
  const [loadingCharts, setLoadingCharts] = useState(true);
  const [loadingMoods, setLoadingMoods] = useState(true);
  const [loadingMoodPlaylists, setLoadingMoodPlaylists] = useState(false);
  const [loadingPlaylistId, setLoadingPlaylistId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const playQueue = usePlayerStore((s) => s.playQueue);
  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);
  const isEffectiveOffline = !isOnline || manualOfflineMode;

  useEffect(() => {
    if (isEffectiveOffline) {
      setLoadingCharts(false);
      return;
    }
    let active = true;
    setLoadingCharts(true);
    setError(null);
    void apiClient
      .getExploreCharts(country)
      .then((res) => {
        if (active) {
          setCharts(res);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Nie udało się pobrać list przebojów');
        }
      })
      .finally(() => {
        if (active) {
          setLoadingCharts(false);
        }
      });

    return () => {
      active = false;
    };
  }, [country, isEffectiveOffline]);

  useEffect(() => {
    if (isEffectiveOffline) {
      setLoadingMoods(false);
      return;
    }
    let active = true;
    setLoadingMoods(true);
    void apiClient
      .getExploreMoods()
      .then((res) => {
        if (active) {
          setMoods(res);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) {
          setLoadingMoods(false);
        }
      });

    return () => {
      active = false;
    };
  }, [isEffectiveOffline]);

  const handleSelectMood = async (item: MoodItem) => {
    setSelectedMood(item);
    setLoadingMoodPlaylists(true);
    setMoodPlaylists([]);
    try {
      const res = await apiClient.getExploreMoodPlaylists(item.params);
      setMoodPlaylists(res.playlists ?? []);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Nie udało się załadować playlist nastroju'
      );
    } finally {
      setLoadingMoodPlaylists(false);
    }
  };

  const handleOpenOrPlayExplorePlaylist = async (
    pl: MoodPlaylistItem,
    playImmediately: boolean
  ) => {
    setLoadingPlaylistId(pl.playlistId);
    try {
      const detail = await apiClient.getExplorePlaylist(pl.playlistId, 40);
      const tracks = detail.tracks.map((item) => {
        const base = unwrapEnrichedTrack(item);
        return { ...base, liked: likedOverrides[base.id] ?? base.liked };
      });
      if (tracks.length === 0) {
        onNotify('Ta playlista nie zawiera obecnie dostępnych utworów.');
        return;
      }
      if (playImmediately) {
        await playQueue(tracks, 0);
        onNotify(`Odtwarzanie playlisty „${pl.title}”`);
      } else {
        onSelectView({
          type: 'collection',
          kind: 'catalog',
          title: detail.title || pl.title,
          subtitle: `Odkrywaj · ${tracks.length} utworów`,
          tracks,
        });
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Nie udało się otworzyć playlisty');
    } finally {
      setLoadingPlaylistId(null);
    }
  };

  if (isEffectiveOffline) {
    return (
      <div className="empty-state">
        <Compass size={40} style={{ marginBottom: 10 }} />
        <h3>Zakładka Odkrywaj wymaga internetu</h3>
        <p>Wyłącz Tryb Offline lub przejdź do zakładki Pobrane.</p>
      </div>
    );
  }

  const chartSongs: Track[] = (charts?.songs ?? []).slice(0, 15).map((item) => {
    const base = unwrapEnrichedTrack(item);
    return { ...base, liked: likedOverrides[base.id] ?? base.liked };
  });

  return (
    <div className="rich-page">
      <div className="topbar-row">
        <div>
          <h2 className="page-title">Odkrywaj</h2>
          <p className="page-subtitle">Listy przebojów, najpopularniejsi artyści oraz nastroje</p>
        </div>

        <div className="pill-row">
          <button
            type="button"
            className={`pill ${country === 'PL' ? 'active' : ''}`}
            onClick={() => setCountry('PL')}
          >
            <Flame size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
            Polska (PL)
          </button>
          <button
            type="button"
            className={`pill ${country === 'ZZ' ? 'active' : ''}`}
            onClick={() => setCountry('ZZ')}
          >
            <Globe size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
            Świat (Global)
          </button>
        </div>
      </div>

      {error && <div className="alert-error">{error}</div>}

      {/* Top Songs Chart */}
      <section className="section-block">
        <div className="section-header-row">
          <h3 className="section-title">
            Top Listy — {country === 'PL' ? 'Polska' : 'Świat'}
          </h3>
          {chartSongs.length > 0 && (
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '6px 14px', fontSize: 12 }}
              onClick={() => void playQueue(chartSongs, 0)}
            >
              <Play size={13} fill="currentColor" /> Odtwórz Top {chartSongs.length}
            </button>
          )}
        </div>

        {loadingCharts ? (
          <div className="empty-state" style={{ padding: '24px 0' }}>
            Ładowanie listy przebojów…
          </div>
        ) : chartSongs.length === 0 ? (
          <div className="empty-state" style={{ padding: '24px 0' }}>
            Brak pozycji na liście przebojów.
          </div>
        ) : (
          <div className="track-table">
            <div className="track-table-header">
              <span>#</span>
              <span />
              <span>TYTUŁ</span>
              <span />
              <span style={{ textAlign: 'right' }}>CZAS</span>
            </div>
            {chartSongs.map((track, idx) => (
              <TrackRow
                key={track.id}
                track={track}
                index={idx}
                playlists={playlists}
                onPlay={() => void playQueue(chartSongs, idx)}
                onToggleLike={(t) => void onToggleLike(t)}
                onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
                onOpenArtist={
                  track.artistBrowseId
                    ? () => onSelectView({ type: 'artist', browseId: track.artistBrowseId! })
                    : undefined
                }
                onOpenAlbum={
                  track.albumBrowseId
                    ? () => onSelectView({ type: 'album', browseId: track.albumBrowseId! })
                    : undefined
                }
              />
            ))}
          </div>
        )}
      </section>

      {/* Top Artists */}
      {charts && charts.artists.length > 0 && (
        <section className="section-block">
          <h3 className="section-title">Najpopularniejsi artyści</h3>
          <div className="profile-artists-grid">
            {charts.artists.slice(0, 10).map((artist) => (
              <button
                key={artist.browseId}
                type="button"
                className="profile-artist-card"
                onClick={() => onSelectView({ type: 'artist', browseId: artist.browseId })}
              >
                <div className="profile-artist-avatar">
                  {artist.thumbnailUrl ? (
                    <img src={artist.thumbnailUrl} alt={artist.name} loading="lazy" />
                  ) : (
                    <span>{artist.name.slice(0, 1).toUpperCase()}</span>
                  )}
                </div>
                <div className="profile-artist-name">
                  {artist.rank ? `#${artist.rank} ` : ''}
                  {artist.name}
                </div>
                {artist.subscribers && (
                  <div className="profile-artist-sub">{artist.subscribers}</div>
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Moods & Genres */}
      <section className="section-block">
        <div className="section-header-row">
          <h3 className="section-title">
            <Sparkles size={16} style={{ marginRight: 6, verticalAlign: 'middle', color: '#FF6A3D' }} />
            Nastroje i gatunki
          </h3>
        </div>

        {loadingMoods ? (
          <div className="empty-state" style={{ padding: '20px 0' }}>
            Ładowanie kategorii nastrojów…
          </div>
        ) : (
          (moods?.sections ?? []).map((sec) => (
            <div key={sec.title} style={{ marginBottom: 16 }}>
              <div className="detail-kicker" style={{ marginBottom: 10 }}>
                {sec.title}
              </div>
              <div className="mood-chips-grid">
                {sec.items.map((item, idx) => {
                  const active = selectedMood?.params === item.params;
                  return (
                    <button
                      key={`${sec.title}-${item.params}`}
                      type="button"
                      className={`mood-category-tile ${active ? 'active' : ''}`}
                      style={{
                        borderLeftColor: active
                          ? '#FF6A3D'
                          : MOOD_COLORS[idx % MOOD_COLORS.length],
                      }}
                      onClick={() => void handleSelectMood(item)}
                    >
                      {item.title}
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}

        {/* Selected Mood Playlists */}
        {selectedMood && (
          <div className="mood-playlists-panel">
            <div className="section-header-row" style={{ marginBottom: 12 }}>
              <h4 className="section-title" style={{ fontSize: 16 }}>
                Playlisty: {selectedMood.title}
              </h4>
            </div>
            {loadingMoodPlaylists ? (
              <div className="empty-state" style={{ padding: '18px 0' }}>
                Ładowanie playlist…
              </div>
            ) : moodPlaylists.length === 0 ? (
              <div className="empty-state" style={{ padding: '18px 0' }}>
                Brak playlist dla tej kategorii.
              </div>
            ) : (
              <div className="explore-card-grid">
                {moodPlaylists.map((pl) => {
                  const isBusy = loadingPlaylistId === pl.playlistId;
                  return (
                    <div key={pl.playlistId} className="explore-media-card">
                      <button
                        type="button"
                        className="explore-media-thumb-btn"
                        disabled={isBusy}
                        onClick={() => void handleOpenOrPlayExplorePlaylist(pl, false)}
                      >
                        <div className="explore-media-thumb">
                          {pl.thumbnailUrl ? (
                            <img src={pl.thumbnailUrl} alt={pl.title} loading="lazy" />
                          ) : (
                            <Music size={30} />
                          )}
                        </div>
                      </button>
                      <div className="explore-media-title">{pl.title}</div>
                      {pl.author && <div className="explore-media-sub">{pl.author}</div>}
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ marginTop: 8, padding: '6px 10px', fontSize: 12, width: '100%', justifyContent: 'center' }}
                        disabled={isBusy}
                        onClick={() => void handleOpenOrPlayExplorePlaylist(pl, true)}
                      >
                        <Play size={12} fill="currentColor" />
                        {isBusy ? 'Ładowanie…' : 'Odtwórz'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
