import { useEffect, useState } from 'react';
import {
  unwrapEnrichedTrack,
  type AlbumDetailResponse,
  type PlaylistSummary,
  type Track,
} from '@sonus/shared';
import { ArrowLeft, Disc, Play, Shuffle } from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';
import type { ActiveView } from './Sidebar';
import { TrackRow } from './TrackRow';

interface AlbumViewProps {
  browseId: string;
  playlists: PlaylistSummary[];
  likedOverrides: Record<string, boolean>;
  onSelectView: (view: ActiveView) => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
}

export function AlbumView({
  browseId,
  playlists,
  likedOverrides,
  onSelectView,
  onToggleLike,
  onAddToPlaylist,
}: AlbumViewProps) {
  const [album, setAlbum] = useState<AlbumDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const playQueue = usePlayerStore((s) => s.playQueue);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void apiClient
      .getAlbum(browseId)
      .then((res) => {
        if (active) {
          setAlbum(res);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Nie udało się załadować albumu');
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [browseId]);

  if (loading) {
    return <div className="empty-state">Ładowanie albumu…</div>;
  }

  if (error || !album) {
    return (
      <div>
        <button
          type="button"
          className="btn-secondary"
          style={{ marginBottom: 14 }}
          onClick={() => onSelectView({ type: 'explore' })}
        >
          <ArrowLeft size={15} /> Wróć
        </button>
        <div className="alert-error">{error ?? 'Nie znaleziono albumu'}</div>
      </div>
    );
  }

  const tracks: Track[] = album.tracks.map((item) => {
    const base = unwrapEnrichedTrack(item);
    return {
      ...base,
      liked: likedOverrides[base.id] ?? base.liked,
    };
  });

  return (
    <div className="rich-page">
      <div>
        <button
          type="button"
          className="btn-secondary"
          style={{ padding: '6px 12px', fontSize: 12 }}
          onClick={() =>
            album.artistBrowseId
              ? onSelectView({ type: 'artist', browseId: album.artistBrowseId })
              : onSelectView({ type: 'explore' })
          }
        >
          <ArrowLeft size={14} /> {album.artistBrowseId ? album.artist : 'Wróć'}
        </button>
      </div>

      <div className="detail-hero">
        <div className="detail-cover">
          {album.coverUrl ? (
            <img src={album.coverUrl} alt={album.title} />
          ) : (
            <Disc size={46} />
          )}
        </div>
        <div>
          <div className="detail-kicker">Album{album.year ? ` · ${album.year}` : ''}</div>
          <h2 className="detail-title">{album.title}</h2>
          <p className="detail-meta">
            {album.artistBrowseId ? (
              <button
                type="button"
                className="link-inline"
                style={{ fontSize: 14 }}
                onClick={() =>
                  onSelectView({ type: 'artist', browseId: album.artistBrowseId! })
                }
              >
                {album.artist}
              </button>
            ) : (
              <span>{album.artist}</span>
            )}{' '}
            · {tracks.length} {tracks.length === 1 ? 'utwór' : 'utworów'}
            {album.duration ? ` · ${album.duration}` : ''}
          </p>
        </div>
      </div>

      <div className="detail-actions">
        <button
          type="button"
          className="circle-play-lg"
          disabled={tracks.length === 0}
          title="Odtwórz album"
          onClick={() => void playQueue(tracks, 0)}
        >
          <Play size={18} fill="currentColor" />
        </button>
        <button
          type="button"
          className={`icon-btn ${shuffle ? 'active' : ''}`}
          disabled={tracks.length === 0}
          title="Odtwarzaj losowo"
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

      {tracks.length === 0 ? (
        <div className="empty-state">Brak utworów na tym albumie.</div>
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
              onOpenArtist={
                track.artistBrowseId
                  ? () => onSelectView({ type: 'artist', browseId: track.artistBrowseId! })
                  : undefined
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
