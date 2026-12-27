import { useEffect, useState } from 'react';
import type { PlaylistDetail, PlaylistSummary, Track } from '@sonus/shared';
import { Music, Play, Shuffle, Trash2 } from 'lucide-react';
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
  const shuffle = usePlayerStore((s) => s.shuffle);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);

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

  const coverUrl = detail.coverUrl ?? tracks.find((t) => t.coverUrl)?.coverUrl;

  return (
    <>
      <div className="detail-hero">
        <div className="detail-cover">
          {coverUrl ? <img src={coverUrl} alt={detail.name} /> : <Music size={44} />}
        </div>
        <div>
          <div className="detail-kicker">Playlista</div>
          <h2 className="detail-title">{detail.name}</h2>
          <p className="detail-meta">
            {detail.ownerUsername} · {tracks.length}{' '}
            {tracks.length === 1 ? 'utwór' : 'utworów'}
            {detail.description ? ` · ${detail.description}` : ''}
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

        <button
          type="button"
          className="btn-danger"
          onClick={() => void onDeletePlaylist(detail.id)}
        >
          <Trash2 size={15} /> Usuń playlistę
        </button>
      </div>

      {tracks.length === 0 ? (
        <div className="empty-state">
          <h3>Ta playlista jest pusta</h3>
          <p>Dodaj utwory z zakładki Szukaj lub Ulubione utwory.</p>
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
              playlists={playlists.filter((p) => p.id !== playlistId)}
              onPlay={() => void playQueue(tracks, idx)}
              onToggleLike={(t) => void onToggleLike(t)}
              onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
              onRemoveFromPlaylist={(tid) => void handleRemoveTrack(tid)}
            />
          ))}
        </div>
      )}
    </>
  );
}
