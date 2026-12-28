import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  formatRecommendationReason,
  type ListeningHistoryItem,
  type PlaylistSummary,
  type RecommendedTrackItem,
  type Track,
  type User,
} from '@sonus/shared';
import { Heart, Music, Play, RefreshCw, Search, Sparkles } from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';
import { PlaylistCoverCollage } from './PlaylistCoverCollage';
import type { ActiveView } from './Sidebar';
import { TrackRow } from './TrackRow';

interface HomeViewProps {
  user: User;
  playlists: PlaylistSummary[];
  likedCount: number;
  likedOverrides: Record<string, boolean>;
  onSelectView: (view: ActiveView) => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
}

export function HomeView({
  user,
  playlists,
  likedCount,
  likedOverrides,
  onSelectView,
  onToggleLike,
  onAddToPlaylist,
}: HomeViewProps) {
  const [quickQuery, setQuickQuery] = useState('');
  const [recentHistory, setRecentHistory] = useState<ListeningHistoryItem[]>([]);
  const [recommendations, setRecommendations] = useState<RecommendedTrackItem[]>([]);
  const [coldStart, setColdStart] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const playTrack = usePlayerStore((s) => s.playTrack);
  const playQueue = usePlayerStore((s) => s.playQueue);

  const loadRecommendations = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    }
    try {
      const recRes = await apiClient.getHomeRecommendations(20);
      setRecommendations(recRes.items ?? []);
      setColdStart(recRes.coldStart);
    } catch {
      // Fallback gracefully to catalog tracks if recommendation engine is temporarily unavailable
      try {
        const tracksRes = await apiClient.listTracks(undefined, 0, 15);
        setRecommendations(
          tracksRes.items.map((track) => ({
            track,
            isLiked: track.liked,
            score: 0,
            reason: 'FALLBACK_CATALOG',
          }))
        );
        setColdStart(true);
      } catch {
        setRecommendations([]);
      }
    } finally {
      if (isRefresh) {
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [historyRes] = await Promise.all([
          apiClient.listHistory(0, 12).catch(() => null),
          loadRecommendations(false),
        ]);
        if (active && historyRes) {
          setRecentHistory(historyRes.items);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [loadRecommendations]);

  const handleQuickSearch = (e: FormEvent) => {
    e.preventDefault();
    onSelectView({ type: 'search', initialQuery: quickQuery.trim() });
  };

  // Deduplicate recently played tracks
  const seenIds = new Set<string>();
  const recentTracks: Track[] = [];
  for (const item of recentHistory) {
    if (!seenIds.has(item.track.id)) {
      seenIds.add(item.track.id);
      recentTracks.push({
        ...item.track,
        liked: likedOverrides[item.track.id] ?? item.track.liked,
      });
    }
    if (recentTracks.length >= 4) {
      break;
    }
  }

  const hydratedRecommendations = recommendations.map((item) => {
    const liked = likedOverrides[item.track.id] ?? item.isLiked ?? item.track.liked;
    return {
      ...item,
      isLiked: liked,
      track: {
        ...item.track,
        liked,
      },
    };
  });
  const recommendedTracks = hydratedRecommendations.map((r) => r.track);

  return (
    <>
      <div className="topbar-row">
        <h2 className="page-title">Dzień dobry, {user.username}</h2>
        <form className="quick-search-box" onSubmit={handleQuickSearch}>
          <Search size={15} color="#6B6874" />
          <input
            type="text"
            placeholder="Szukaj utworów, artystów…"
            value={quickQuery}
            onChange={(e) => setQuickQuery(e.target.value)}
          />
        </form>
      </div>

      {/* Ostatnio odtwarzane */}
      <section className="section-block">
        <h3 className="section-heading">Ostatnio odtwarzane</h3>
        <div className="cards-row">
          <button
            type="button"
            className="media-card"
            onClick={() => onSelectView({ type: 'likes' })}
          >
            <div className="media-card-cover liked-tile">
              <Heart size={36} fill="#FF6A3D" stroke="none" />
            </div>
            <div className="media-card-title">Ulubione utwory</div>
            <div className="media-card-sub">
              {likedCount} {likedCount === 1 ? 'utwór' : 'utworów'}
            </div>
          </button>

          {playlists.slice(0, 2).map((pl) => (
            <button
              key={pl.id}
              type="button"
              className="media-card"
              onClick={() => onSelectView({ type: 'playlist', playlistId: pl.id })}
            >
              <div className="media-card-cover">
                <PlaylistCoverCollage
                  coverUrl={pl.coverUrl}
                  coverUrls={pl.coverUrls}
                  alt={pl.name}
                  iconSize={32}
                />
              </div>
              <div className="media-card-title">{pl.name}</div>
              <div className="media-card-sub">Playlista · {pl.trackCount}</div>
            </button>
          ))}

          {recentTracks.map((track) => (
            <button
              key={track.id}
              type="button"
              className="media-card"
              onClick={() => void playTrack(track, recentTracks)}
            >
              <div className="media-card-cover">
                {track.coverUrl ? (
                  <img src={track.coverUrl} alt={track.title} />
                ) : (
                  <Music size={32} />
                )}
              </div>
              <div className="media-card-title" title={track.title}>
                {track.title}
              </div>
              <div className="media-card-sub" title={track.artist}>
                {track.artist}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Warm Amber Feature Card ("DLA CIEBIE") powered by AI Recommendations */}
      <button
        type="button"
        className="feature-banner"
        onClick={() => {
          if (recommendedTracks.length > 0) {
            onSelectView({
              type: 'collection',
              kind: 'catalog',
              title: coldStart ? 'Odkryj na start' : 'Odkryj w tym tygodniu',
              subtitle: coldStart
                ? `Popularne i odkrycia AI · ${recommendedTracks.length} utworów`
                : `Rekomendacje AI (pgvector + odkrycia) · ${recommendedTracks.length} utworów`,
              tracks: recommendedTracks,
            });
          } else {
            onSelectView({ type: 'search' });
          }
        }}
      >
        <div className="feature-banner-content">
          <span className="feature-banner-kicker">
            Dla Ciebie {coldStart ? '· Na start' : '· AI'}
          </span>
          <span className="feature-banner-title">Odkryj w tym tygodniu</span>
          <span className="feature-banner-desc">
            {recommendedTracks.length > 0
              ? coldStart
                ? `${recommendedTracks.length} popularnych utworów i odkryć — słuchaj i polub kilka, by spersonalizować profil AI`
                : `${recommendedTracks.length} utworów dobranych do Twojego gustu przez LAION-CLAP i odkrycia`
              : 'Przeszukaj YouTube, SoundCloud i lokalną bibliotekę, aby zbudować swoją kolekcję'}
          </span>
        </div>
        {recommendedTracks.length > 0 && (
          <span
            className="circle-play-lg"
            onClick={(e) => {
              e.stopPropagation();
              void playQueue(recommendedTracks, 0);
            }}
            title="Odtwórz miks Dla Ciebie"
          >
            <Play size={18} fill="currentColor" />
          </span>
        )}
      </button>

      {/* Sekcja "Dla Ciebie" z wynikami GET /api/v1/recommendations/home */}
      <section className="section-block">
        <div className="topbar-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={16} color="#FF6A3D" />
            <h3 className="section-heading">Dla Ciebie</h3>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={refreshing || loading}
              onClick={() => void loadRecommendations(true)}
            >
              <RefreshCw size={13} /> {refreshing ? 'Odświeżanie…' : 'Odśwież'}
            </button>
            {recommendedTracks.length > 0 && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void playQueue(recommendedTracks, 0)}
              >
                <Play size={13} fill="currentColor" /> Odtwórz miks
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="empty-state">Dobieranie rekomendacji AI…</div>
        ) : hydratedRecommendations.length === 0 ? (
          <div className="empty-state">
            <h3>Brak rekomendacji</h3>
            <p>Użyj wyszukiwarki w górnym rogu, aby odtworzyć i polubić pierwsze utwory.</p>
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
            {hydratedRecommendations.slice(0, 12).map((item, idx) => (
              <TrackRow
                key={item.track.id}
                track={item.track}
                index={idx}
                playlists={playlists}
                onPlay={() => void playTrack(item.track, recommendedTracks)}
                onToggleLike={(t) => void onToggleLike(t)}
                onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
                extraBadge={{
                  label: formatRecommendationReason(item.reason),
                  className:
                    item.reason === 'VECTOR_SIMILARITY'
                      ? 'badge-ai'
                      : item.reason === 'FORGOTTEN_FAVORITE'
                        ? 'badge-cached'
                        : 'badge-soundcloud',
                }}
              />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
