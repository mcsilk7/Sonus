import { useEffect, useState } from 'react';
import type { ListeningHistoryItem, PlaylistSummary, Track } from '@sonus/shared';
import { RefreshCw } from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';
import { TrackRow } from './TrackRow';

interface HistoryViewProps {
  playlists: PlaylistSummary[];
  likedOverrides: Record<string, boolean>;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
}

export function HistoryView({
  playlists,
  likedOverrides,
  onToggleLike,
  onAddToPlaylist,
}: HistoryViewProps) {
  const [items, setItems] = useState<ListeningHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const playTrack = usePlayerStore((s) => s.playTrack);

  const loadHistory = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.listHistory(0, 50);
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się pobrać historii odsłuchań');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  const mappedTracks = items.map((item) => ({
    ...item.track,
    liked: likedOverrides[item.track.id] ?? item.track.liked,
  }));

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 className="page-title">Historia odsłuchań</h2>
          <p className="page-subtitle">
            Ostatnio odtwarzane utwory (każdy wpis publikuje zdarzenie TRACK_PLAYED na Redis Streams)
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => void loadHistory()}>
          <RefreshCw size={15} /> Odśwież
        </button>
      </div>

      {error && <div className="alert-error">{error}</div>}

      {loading ? (
        <div className="empty-state">Ładowanie historii...</div>
      ) : items.length === 0 ? (
        <div className="empty-state">
          <h3>Brak historii odsłuchań</h3>
          <p>Odtwórz lub pomiń utwór, aby pojawił się tutaj pierwszy wpis.</p>
        </div>
      ) : (
        <div className="track-list">
          {items.map((entry, idx) => {
            const track = mappedTracks[idx];
            const extraBadge = entry.completed
              ? { label: 'Ukończony', className: 'badge-cached' }
              : entry.skipped
                ? { label: 'Pominięty', className: 'badge-skipped' }
                : null;
            return (
              <TrackRow
                key={entry.id}
                track={track}
                index={idx}
                playlists={playlists}
                onPlay={() => void playTrack(track, mappedTracks)}
                onToggleLike={(t) => void onToggleLike(t)}
                onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
                extraBadge={extraBadge}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
