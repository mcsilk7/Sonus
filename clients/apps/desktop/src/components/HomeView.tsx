import { useEffect, useState, type FormEvent } from 'react';
import type { ListeningHistoryItem, PlaylistSummary, Track, User } from '@sonus/shared';
import { Heart, Music, Play, Search } from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';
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
  const [catalogTracks, setCatalogTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);

  const playTrack = usePlayerStore((s) => s.playTrack);
  const playQueue = usePlayerStore((s) => s.playQueue);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [historyRes, tracksRes] = await Promise.all([
          apiClient.listHistory(0, 12).catch(() => null),
          apiClient.listTracks(undefined, 0, 20).catch(() => null),
        ]);
        if (!active) {
          return;
        }
        if (historyRes) {
          setRecentHistory(historyRes.items);
        }
        if (tracksRes) {
          setCatalogTracks(tracksRes.items);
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
  }, []);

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

  const hydratedCatalog = catalogTracks.map((t) => ({
    ...t,
    liked: likedOverrides[t.id] ?? t.liked,
  }));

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

      {/* Ostatnio odtwarzane (cards matching board 12) */}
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
                {pl.coverUrl ? (
                  <img src={pl.coverUrl} alt={pl.name} />
                ) : (
                  <Music size={32} />
                )}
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
              <div className="media-card-title">{track.title}</div>
              <div className="media-card-sub">{track.artist}</div>
            </button>
          ))}
        </div>
      </section>

      {/* Warm Amber Feature Card ("DLA CIEBIE") */}
      <button
        type="button"
        className="feature-banner"
        onClick={() => {
          if (hydratedCatalog.length > 0) {
            onSelectView({
              type: 'collection',
              kind: 'catalog',
              title: 'Odkryj w tym tygodniu',
              subtitle: `Katalog Sonus · ${hydratedCatalog.length} utworów gotowych do odtwarzania`,
              tracks: hydratedCatalog,
            });
          } else {
            onSelectView({ type: 'search' });
          }
        }}
      >
        <div className="feature-banner-content">
          <span className="feature-banner-kicker">Dla Ciebie</span>
          <span className="feature-banner-title">Odkryj w tym tygodniu</span>
          <span className="feature-banner-desc">
            {hydratedCatalog.length > 0
              ? `${hydratedCatalog.length} utworów z Twojego katalogu YouTube, SoundCloud i R2`
              : 'Przeszukaj YouTube, SoundCloud i lokalną bibliotekę, aby zbudować swoją kolekcję'}
          </span>
        </div>
        {hydratedCatalog.length > 0 && (
          <span
            className="circle-play-lg"
            onClick={(e) => {
              e.stopPropagation();
              void playQueue(hydratedCatalog, 0);
            }}
            title="Odtwórz katalog"
          >
            <Play size={18} fill="currentColor" />
          </span>
        )}
      </button>

      {/* Polecane / Katalog utworów */}
      <section className="section-block">
        <h3 className="section-heading">Polecane dla Ciebie</h3>
        {loading ? (
          <div className="empty-state">Ładowanie rekomendacji...</div>
        ) : hydratedCatalog.length === 0 ? (
          <div className="empty-state">
            <h3>Brak utworów w bibliotece</h3>
            <p>Użyj wyszukiwarki w górnym rogu, aby dodać i odtworzyć pierwsze utwory.</p>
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
            {hydratedCatalog.slice(0, 8).map((track, idx) => (
              <TrackRow
                key={track.id}
                track={track}
                index={idx}
                playlists={playlists}
                onPlay={() => void playTrack(track, hydratedCatalog)}
                onToggleLike={(t) => void onToggleLike(t)}
                onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
              />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
