import { useEffect, useState } from 'react';
import {
  unwrapEnrichedTrack,
  type ExplorePlaylistDetailResponse,
  type PlaylistSummary,
  type Track,
} from '@sonus/shared';
import {
  ArrowLeft,
  BookmarkCheck,
  BookmarkPlus,
  ListMusic,
  ListPlus,
  Play,
  Shuffle,
} from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';
import type { ActiveView } from './Sidebar';
import { TrackRow } from './TrackRow';

interface ExplorePlaylistViewProps {
  playlistId: string;
  titleHint?: string;
  playlists: PlaylistSummary[];
  likedOverrides: Record<string, boolean>;
  onSelectView: (view: ActiveView) => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  onPlaylistSaved: (savedPlaylistId: string) => Promise<void>;
  onNotify: (message: string) => void;
}

export function ExplorePlaylistView({
  playlistId,
  titleHint,
  playlists,
  likedOverrides,
  onSelectView,
  onToggleLike,
  onAddToPlaylist,
  onPlaylistSaved,
  onNotify,
}: ExplorePlaylistViewProps) {
  const [detail, setDetail] = useState<ExplorePlaylistDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedLibraryId, setSavedLibraryId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const playQueue = usePlayerStore((s) => s.playQueue);
  const addToQueue = usePlayerStore((s) => s.addToQueue);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setSavedLibraryId(null);
    void apiClient
      .getExplorePlaylist(playlistId, 50)
      .then((res) => {
        if (active) {
          setDetail(res);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Nie udało się załadować playlisty'
          );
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
  }, [playlistId]);

  const handleSaveToLibrary = async () => {
    if (saving) {
      return;
    }
    if (savedLibraryId) {
      onSelectView({ type: 'playlist', playlistId: savedLibraryId });
      return;
    }
    setSaving(true);
    try {
      const saved = await apiClient.saveExplorePlaylist(playlistId, {
        isPublic: false,
        limit: 50,
      });
      setSavedLibraryId(saved.id);
      await onPlaylistSaved(saved.id);
      onNotify(`Zapisano playlistę „${saved.name}” w Twojej bibliotece`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Nie udało się zapisać playlisty'
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="rich-page">
        <div className="skeleton-hero" />
        <div className="skeleton-line" style={{ width: '40%' }} />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="rich-page">
        <div>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '6px 12px', fontSize: 12 }}
            onClick={() => onSelectView({ type: 'explore' })}
          >
            <ArrowLeft size={14} /> Odkrywaj
          </button>
        </div>
        <div className="alert-error">
          {error ?? `Nie znaleziono playlisty${titleHint ? ` „${titleHint}”` : ''}`}
        </div>
      </div>
    );
  }

  const tracks: Track[] = detail.tracks.map((item) => {
    const base = unwrapEnrichedTrack(item);
    return {
      ...base,
      liked: likedOverrides[base.id] ?? base.liked,
    };
  });

  const handleQueueAll = () => {
    for (const track of tracks) {
      addToQueue(track);
    }
    onNotify(`Dodano ${tracks.length} utworów do kolejki`);
  };

  return (
    <div className="rich-page">
      <div>
        <button
          type="button"
          className="btn-secondary"
          style={{ padding: '6px 12px', fontSize: 12 }}
          onClick={() => onSelectView({ type: 'explore' })}
        >
          <ArrowLeft size={14} /> Odkrywaj
        </button>
      </div>

      <div className="detail-hero">
        <div className="detail-cover">
          {detail.coverUrl ? (
            <img src={detail.coverUrl} alt={detail.title} />
          ) : (
            <ListMusic size={46} />
          )}
        </div>
        <div>
          <div className="detail-kicker">Popularna playlista · Odkrywaj</div>
          <h2 className="detail-title">{detail.title}</h2>
          {detail.description && (
            <p className="detail-meta" style={{ marginTop: 4, maxWidth: 620 }}>
              {detail.description}
            </p>
          )}
          <p className="detail-meta">
            {detail.author ? `${detail.author} · ` : ''}
            {tracks.length} {tracks.length === 1 ? 'utwór' : 'utworów'}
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
          <Play size={16} fill="currentColor" /> Odtwórz wszystko
        </button>

        <button
          type="button"
          className="btn-secondary"
          disabled={tracks.length === 0 || saving}
          onClick={() => void handleSaveToLibrary()}
        >
          {savedLibraryId ? (
            <>
              <BookmarkCheck size={15} color="#6BA36B" /> Otwórz w bibliotece
            </>
          ) : (
            <>
              <BookmarkPlus size={15} />
              {saving ? 'Zapisywanie…' : 'Zapisz w mojej bibliotece'}
            </>
          )}
        </button>

        <button
          type="button"
          className="btn-secondary"
          disabled={tracks.length === 0}
          onClick={handleQueueAll}
        >
          <ListPlus size={15} /> Do kolejki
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
          <Shuffle size={18} />
        </button>
      </div>

      {tracks.length === 0 ? (
        <div className="empty-state">Brak dostępnych utworów na tej playliście.</div>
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
              onOpenAlbum={
                track.albumBrowseId
                  ? () => onSelectView({ type: 'album', browseId: track.albumBrowseId! })
                  : undefined
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
