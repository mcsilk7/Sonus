import { useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import type { PlaylistSummary, SourceProvider, Track } from '@sonus/shared';
import { Search } from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';
import { TrackRow } from './TrackRow';

const ALL_PROVIDERS: { key: SourceProvider; label: string }[] = [
  { key: 'YOUTUBE', label: 'YouTube' },
  { key: 'SOUNDCLOUD', label: 'SoundCloud' },
  { key: 'LOCAL', label: 'Lokalne (R2)' },
];

interface SearchViewProps {
  playlists: PlaylistSummary[];
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  results: Track[];
  setResults: Dispatch<SetStateAction<Track[]>>;
}

export function SearchView({
  playlists,
  onToggleLike,
  onAddToPlaylist,
  results,
  setResults,
}: SearchViewProps) {
  const [query, setQuery] = useState('');
  const [providers, setProviders] = useState<SourceProvider[]>(['YOUTUBE', 'SOUNDCLOUD', 'LOCAL']);
  const [loading, setLoading] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [providerErrors, setProviderErrors] = useState<Record<string, string>>({});

  const playTrack = usePlayerStore((s) => s.playTrack);

  const toggleProvider = (provider: SourceProvider) => {
    setProviders((prev) => {
      if (prev.includes(provider)) {
        return prev.length > 1 ? prev.filter((p) => p !== provider) : prev;
      }
      return [...prev, provider];
    });
  };

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      return;
    }

    setLoading(true);
    setError(null);
    setProviderErrors({});
    try {
      const response = await apiClient.search(trimmed, providers, 10);
      setResults(response.results);
      setProviderErrors(response.providerErrors ?? {});
      setSearchedQuery(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd podczas wyszukiwania');
    } finally {
      setLoading(false);
    }
  };

  const providerErrorEntries = Object.entries(providerErrors);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 className="page-title">Wyszukiwanie</h2>
          <p className="page-subtitle">
            Przeszukuj jednocześnie YouTube, SoundCloud oraz bibliotekę lokalną
          </p>
        </div>
      </div>

      <form className="search-form" onSubmit={handleSearch}>
        <div className="search-input-wrap">
          <Search size={18} />
          <input
            className="search-input"
            type="text"
            placeholder="Wpisz tytuł utworu lub wykonawcę (np. Daft Punk, Taco Hemingway)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <button className="btn-primary" style={{ width: 'auto', padding: '0 22px' }} type="submit" disabled={loading}>
          {loading ? 'Szukam...' : 'Szukaj'}
        </button>
      </form>

      <div className="provider-pills">
        {ALL_PROVIDERS.map(({ key, label }) => {
          const active = providers.includes(key);
          return (
            <button
              key={key}
              type="button"
              className={`provider-pill ${active ? 'active' : ''}`}
              onClick={() => toggleProvider(key)}
            >
              {label}
            </button>
          );
        })}
      </div>

      {error && <div className="alert-error">{error}</div>}

      {providerErrorEntries.length > 0 && (
        <div className="alert-warning">
          Część źródeł zgłosiła błąd:{' '}
          {providerErrorEntries.map(([prov, msg]) => `${prov}: ${msg}`).join(' | ')}
        </div>
      )}

      {results.length > 0 ? (
        <div className="track-list">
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
          <p>Spróbuj innej frazy lub włącz dodatkowe źródła wyszukiwania.</p>
        </div>
      ) : (
        <div className="empty-state">
          <h3>Zacznij od wyszukania utworu</h3>
          <p>Wyniki ze wszystkich źródeł mają wspólne UUID — możesz je od razu odtwarzać, polubić lub dodać do playlisty.</p>
        </div>
      )}
    </div>
  );
}
