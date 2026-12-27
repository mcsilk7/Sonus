import { useEffect, useState } from 'react';
import type { PlaylistDetail, PlaylistSummary, Track } from '@sonus/shared';
import { Play, Trash2 } from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';
import { TrackRow } from './TrackRow';

interface PlaylistViewProps {
  playlistId: string;
  playlists: PlaylistSummary[];
  likedOverrides: Record<string, boolean>;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  onDeletePlaylist: (playlistId: string) => Promise<void>;
  onPlaylistMutated: () => Promise<void>;
}

export function PlaylistView({
  playlistId,
  playlists,
  likedOverrides,
  onToggleLike,
  onAddToPlaylist,
  onDeletePlaylist,
  onPlaylistMutated,
}: PlaylistViewProps) {
  const [detail, setDetail] = useState<PlaylistDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const playQueue = usePlayerStore((s) => s.playQueue);

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getPlaylist(playlistId);
      setDetail(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się pobrać playlisty');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDetail();
  }, [playlistId]);

  const handleRemoveTrack = async (trackId: string) => {
    try {
      const updated = await apiClient.removeTrackFromPlaylist(playlistId, trackId);
      setDetail(updated);
      await onPlaylistMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się usunąć utworu');
    }
  };

  if (loading) {
    return <div className="empty-state">Ładowanie playlisty...</div>;
  }

  if (error || !detail) {
    return <div className="alert-error">{error ?? 'Nie znaleziono playlisty'}</div>;
  }

  const tracks = detail.tracks.map((item) => ({
    ...item.track,
    liked: likedOverrides[item.track.id] ?? item.track.liked,
  }));

  return (
    <div>
      <div className="page-header">
        <div>
          <h2 className="page-title">{detail.name}</h2>
          <p className="page-subtitle">
            {detail.description ? `${detail.description} · ` : ''}
            {tracks.length} {tracks.length === 1 ? 'utwór' : 'utworów'} · autor: {detail.ownerUsername}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            type="button"
            className="btn-primary"
            style={{ width: 'auto' }}
            disabled={tracks.length === 0}
            onClick={() => void playQueue(tracks, 0)}
          >
            <Play size={16} /> Odtwórz wszystko
          </button>
          <button
            type="button"
            className="btn-danger"
            onClick={() => void onDeletePlaylist(detail.id)}
          >
            <Trash2 size={15} /> Usuń
          </button>
        </div>
      </div>

      {tracks.length === 0 ? (
        <div className="empty-state">
          <h3>Ta playlista jest pusta</h3>
          <p>Dodaj utwory z zakładki Wyszukaj lub Polubione.</p>
        </div>
      ) : (
        <div className="track-list">
          {tracks.map((track, idx) => (
            <TrackRow
              key={track.id}
              track={track}
              index={idx}
              playlists={playlists.filter((p) => p.id !== playlistId)}
              onPlay={() => void playQueue(tracks, idx)}
              onToggleLike={(t) => void onToggleLike(t)}
              onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
              onRemoveFromPlaylist={(tid) => void handleRemoveTrack(tid)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
