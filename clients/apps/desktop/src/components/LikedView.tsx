import { useEffect, useState } from 'react';
import type { PlaylistSummary, Track } from '@sonus/shared';
import { Play } from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';
import { TrackRow } from './TrackRow';

interface LikedViewProps {
  playlists: PlaylistSummary[];
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  refreshNonce: number;
}

export function LikedView({
  playlists,
  onToggleLike,
  onAddToPlaylist,
  refreshNonce,
}: LikedViewProps) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const playQueue = usePlayerStore((s) => s.playQueue);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiClient.listLikes(0, 100);
        if (active) {
          setTracks(res.items.map((item) => item.track));
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Nie udało się pobrać polubionych utworów');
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
  }, [refreshNonce]);

  if (loading) {
    return <div className="empty-state">Ładowanie polubionych utworów...</div>;
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 className="page-title">Polubione utwory</h2>
          <p className="page-subtitle">
            {tracks.length} {tracks.length === 1 ? 'utwór' : 'utworów'} w Twojej bibliotece
          </p>
        </div>
        <button
          type="button"
          className="btn-primary"
          style={{ width: 'auto' }}
          disabled={tracks.length === 0}
          onClick={() => void playQueue(tracks, 0)}
        >
          <Play size={16} /> Odtwórz wszystko
        </button>
      </div>

      {error && <div className="alert-error">{error}</div>}

      {tracks.length === 0 ? (
        <div className="empty-state">
          <h3>Brak polubionych utworów</h3>
          <p>Kliknij serce przy dowolnym utworze, aby dodać go do tej listy.</p>
        </div>
      ) : (
        <div className="track-list">
          {tracks.map((track, idx) => (
            <TrackRow
              key={track.id}
              track={track}
              index={idx}
              playlists={playlists}
              onPlay={() => void playQueue(tracks, idx)}
              onToggleLike={(t) => void onToggleLike(t)}
              onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
