import { useEffect, useState } from 'react';
import {
  unwrapEnrichedTrack,
  type AlbumDetailResponse,
  type PlaylistSummary,
  type Track,
} from '@sonus/shared';
import {
  ArrowLeft,
  BookmarkCheck,
  BookmarkPlus,
  Disc,
  ListPlus,
  Play,
  Shuffle,
} from 'lucide-react';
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
  onNotify?: (message: string) => void;
}

export function AlbumView({
  browseId,
  playlists,
  likedOverrides,
  onSelectView,
  onToggleLike,
  onAddToPlaylist,
  onNotify,
}: AlbumViewProps) {
  const [album, setAlbum] = useState<AlbumDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaved, setIsSaved] = useState(false);
  const [savingAlbum, setSavingAlbum] = useState(false);

  const playQueue = usePlayerStore((s) => s.playQueue);
  const addToQueue = usePlayerStore((s) => s.addToQueue);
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
          setIsSaved(Boolean(res.saved));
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

  const handleToggleSaveAlbum = async () => {
    if (!album || savingAlbum) {
      return;
    }
    setSavingAlbum(true);
    try {
      if (isSaved) {
        await apiClient.unsaveAlbum(album.browseId);
        setIsSaved(false);
        onNotify?.(`Usunięto album „${album.title}” z zapisanych`);
      } else {
        await apiClient.saveAlbum(album.browseId);
        setIsSaved(true);
        onNotify?.(`Zapisano album „${album.title}” w Twojej bibliotece`);
      }
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Nie udało się zaktualizować zapisu albumu'
      );
    } finally {
      setSavingAlbum(false);
    }
  };

  if (loading) {
    return (
      <div className="rich-page">
        <div className="skeleton-hero" />
        <div className="skeleton-line" style={{ width: '38%' }} />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
      </div>
    );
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
          className="btn-primary"
          style={{ width: 'auto', padding: '10px 20px', borderRadius: 999 }}
          disabled={tracks.length === 0}
          onClick={() => void playQueue(tracks, 0)}
        >
          <Play size={16} fill="currentColor" /> Odtwórz album
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={savingAlbum}
          onClick={() => void handleToggleSaveAlbum()}
        >
          {isSaved ? (
            <>
              <BookmarkCheck size={15} color="#6BA36B" /> Zapisano w bibliotece
            </>
          ) : (
            <>
              <BookmarkPlus size={15} /> {savingAlbum ? 'Zapisywanie…' : 'Zapisz album'}
            </>
          )}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={tracks.length === 0}
          onClick={() => {
            for (const track of tracks) {
              addToQueue(track);
            }
            onNotify?.(`Dodano album „${album.title}” (${tracks.length} utw.) do kolejki`);
          }}
        >
          <ListPlus size={15} /> Dodaj do kolejki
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
