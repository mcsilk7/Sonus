import { useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import type { PlaylistSummary, SourceProvider, Track } from '@sonus/shared';
import { Search, X } from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';
import { TrackRow } from './TrackRow';

type ProviderFilter = 'ALL' | SourceProvider;

const FILTER_PILLS: { key: ProviderFilter; label: string }[] = [
  { key: 'ALL', label: 'Wszystko' },
  { key: 'YOUTUBE', label: 'YouTube' },
  { key: 'SOUNDCLOUD', label: 'SoundCloud' },
  { key: 'LOCAL', label: 'Lokalne' },
];

const MOOD_TILES: { label: string; query: string; bg: string }[] = [
  { label: 'Rock', query: 'Rock', bg: '#3A2416' },
  { label: 'Pop', query: 'Pop', bg: '#243A2C' },
  { label: 'Workout', query: 'Workout', bg: '#2A2440' },
  { label: 'Focus', query: 'Focus', bg: '#1F3A3A' },
  { label: 'Party', query: 'Party', bg: '#3A1F30' },
  { label: 'Chill', query: 'Chill', bg: '#2E2E1F' },
];

interface SearchViewProps {
  initialQuery?: string;
  playlists: PlaylistSummary[];
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  results: Track[];
  setResults: Dispatch<SetStateAction<Track[]>>;
}

export function SearchView({
  initialQuery,
  playlists,
  onToggleLike,
  onAddToPlaylist,
  results,
  setResults,
}: SearchViewProps) {
  const [query, setQuery] = useState(initialQuery ?? '');
  const [filter, setFilter] = useState<ProviderFilter>('ALL');
  const [loading, setLoading] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [providerErrors, setProviderErrors] = useState<Record<string, string>>({});

  const playTrack = usePlayerStore((s) => s.playTrack);

  const runSearch = async (rawQuery: string, activeFilter: ProviderFilter) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) {
      return;
    }

    const providers: SourceProvider[] =
      activeFilter === 'ALL' ? ['YOUTUBE', 'SOUNDCLOUD', 'LOCAL'] : [activeFilter];

    setLoading(true);
    setError(null);
    setProviderErrors({});
    try {
      const response = await apiClient.search(trimmed, providers, 12);
      setResults(response.results);
      setProviderErrors(response.providerErrors ?? {});
      setSearchedQuery(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd podczas wyszukiwania');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialQuery && initialQuery.trim().length > 0) {
      setQuery(initialQuery);
      void runSearch(initialQuery, filter);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query, filter);
  };

  const handleSelectFilter = (next: ProviderFilter) => {
    setFilter(next);
    if (query.trim()) {
      void runSearch(query, next);
    }
  };

  const handleMoodClick = (moodQuery: string) => {
    setQuery(moodQuery);
    void runSearch(moodQuery, filter);
  };

  const providerErrorEntries = Object.entries(providerErrors);

  return (
    <>
      <div className="topbar-row">
        <h2 className="page-title">Szukaj</h2>
      </div>

      <form className="search-bar-form" onSubmit={handleSubmit}>
        <div className="search-bar-wrap">
          <Search size={16} color="#8E8A99" />
          <input
            type="text"
            placeholder="Utwory, artyści, playlisty…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              onClick={() => {
                setQuery('');
                setResults([]);
                setSearchedQuery('');
              }}
              aria-label="Wyczyść"
            >
              <X size={14} />
            </button>
          )}
        </div>
        <button
          className="btn-primary"
          style={{ width: 'auto', padding: '0 22px', borderRadius: 12 }}
          type="submit"
          disabled={loading}
        >
          {loading ? 'Szukam…' : 'Szukaj'}
        </button>
      </form>

      <div className="pill-row">
        {FILTER_PILLS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            className={`pill ${filter === key ? 'active' : ''}`}
            onClick={() => handleSelectFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <div className="alert-error">{error}</div>}

      {providerErrorEntries.length > 0 && (
        <div className="alert-warning">
          Część źródeł zgłosiła błąd:{' '}
          {providerErrorEntries.map(([prov, msg]) => `${prov}: ${msg}`).join(' | ')}
        </div>
      )}

      {results.length > 0 ? (
        <div className="track-table">
          <div className="track-table-header">
            <span>#</span>
            <span />
            <span>TYTUŁ</span>
            <span />
            <span style={{ textAlign: 'right' }}>CZAS</span>
          </div>
          {results.map((track, idx) => (
            <TrackRow
              key={track.id}
              track={track}
              index={idx}
              playlists={playlists}
              onPlay={() => void playTrack(track, results)}
              onToggleLike={(t) => void onToggleLike(t)}
              onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
            />
          ))}
        </div>
      ) : searchedQuery && !loading ? (
        <div className="empty-state">
          <h3>Brak wyników dla „{searchedQuery}”</h3>
          <p>Spróbuj innej frazy lub wybierz filtr „Wszystko”.</p>
        </div>
      ) : (
        <section className="section-block">
          <h3 className="section-heading">Przeglądaj wg nastroju</h3>
          <div className="mood-grid">
            {MOOD_TILES.map((tile) => (
              <button
                key={tile.label}
                type="button"
                className="mood-tile"
                style={{ background: tile.bg }}
                onClick={() => handleMoodClick(tile.query)}
              >
                {tile.label}
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
