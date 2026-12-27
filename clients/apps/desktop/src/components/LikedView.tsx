import { useEffect, useState } from 'react';
import type { PlaylistSummary, Track } from '@sonus/shared';
import { Heart, Play, Shuffle } from 'lucide-react';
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
  const shuffle = usePlayerStore((s) => s.shuffle);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);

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
          setError(err instanceof Error ? err.message : 'Nie udało się pobrać ulubionych utworów');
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
    return <div className="empty-state">Ładowanie ulubionych utworów...</div>;
  }

  return (
    <>
      <div className="detail-hero">
        <div className="detail-cover liked">
          <Heart size={48} fill="#FF6A3D" stroke="none" />
        </div>
        <div>
          <div className="detail-kicker">Playlista</div>
          <h2 className="detail-title">Ulubione utwory</h2>
          <p className="detail-meta">
            {tracks.length} {tracks.length === 1 ? 'utwór' : 'utworów'} w Twojej bibliotece
          </p>
        </div>
      </div>

      <div className="detail-actions">
        <button
          type="button"
          className="circle-play-lg"
          disabled={tracks.length === 0}
          title="Odtwórz wszystko"
          onClick={() => void playQueue(tracks, 0)}
        >
          <Play size={18} fill="currentColor" />
        </button>

        <button
          type="button"
          className={`icon-btn ${shuffle ? 'active' : ''}`}
          title="Odtwarzaj losowo"
          disabled={tracks.length === 0}
          onClick={() => {
            if (!shuffle) {
              toggleShuffle();
            }
            if (tracks.length > 0) {
              void playQueue(tracks, Math.floor(Math.random() * tracks.length));
            }
          }}
        >
          <Shuffle size={19} />
        </button>
      </div>

      {error && <div className="alert-error">{error}</div>}

      {tracks.length === 0 ? (
        <div className="empty-state">
          <h3>Brak ulubionych utworów</h3>
          <p>Kliknij serce przy dowolnym utworze, aby dodać go do tej listy.</p>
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
    </>
  );
}
