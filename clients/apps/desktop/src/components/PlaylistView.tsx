import { useEffect, useState } from 'react';
import type { PlaylistDetail, PlaylistSummary, Track } from '@sonus/shared';
import { CheckCircle2, Download, Play, Shuffle, Trash2 } from 'lucide-react';
import { apiClient, offlineStore, useOfflineStore, usePlayerStore } from '../lib/sonus';
import { PlaylistCoverCollage } from './PlaylistCoverCollage';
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

  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);
  const downloadedTracks = useOfflineStore((s) => s.downloadedTracks);
  const downloadedPlaylists = useOfflineStore((s) => s.downloadedPlaylists);
  const downloadQueue = useOfflineStore((s) => s.downloadQueue);
  const downloadPlaylist = useOfflineStore((s) => s.downloadPlaylist);
  const removeDownloadedPlaylist = useOfflineStore((s) => s.removeDownloadedPlaylist);

  const isEffectiveOffline = !isOnline || manualOfflineMode;

  const buildOfflineDetail = (): PlaylistDetail | null => {
    const offlineState = offlineStore.getState();
    const savedPl = offlineState.downloadedPlaylists[playlistId];
    if (!savedPl) {
      return null;
    }
    const items = savedPl.trackIds
      .map((tid, idx) => {
        const rec = offlineState.downloadedTracks[tid];
        if (!rec) {
          return null;
        }
        return {
          position: idx,
          addedAt: rec.downloadedAt,
          track: rec.track,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    return {
      id: savedPl.id,
      ownerId: savedPl.ownerId,
      ownerUsername: savedPl.ownerUsername,
      name: savedPl.name,
      description: savedPl.description,
      coverUrl: savedPl.coverUrl,
      isPublic: savedPl.isPublic,
      tracks: items,
      createdAt: savedPl.downloadedAt,
      updatedAt: savedPl.downloadedAt,
    };
  };

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    if (isEffectiveOffline) {
      const offlineDetail = buildOfflineDetail();
      if (offlineDetail) {
        setDetail(offlineDetail);
      } else {
        setError('Ta playlista nie została pobrana do trybu offline.');
      }
      setLoading(false);
      return;
    }
    try {
      const data = await apiClient.getPlaylist(playlistId);
      setDetail(data);
    } catch (err) {
      const fallback = buildOfflineDetail();
      if (fallback) {
        setDetail(fallback);
      } else {
        setError(err instanceof Error ? err.message : 'Nie udało się pobrać playlisty');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlistId, isEffectiveOffline]);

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

  const downloadedCount = tracks.filter((t) => Boolean(downloadedTracks[t.id])).length;
  const activeCount = tracks.filter((t) => {
    const task = downloadQueue[t.id];
    return task && (task.status === 'queued' || task.status === 'downloading');
  }).length;
  const isAllDownloaded = tracks.length > 0 && downloadedCount === tracks.length;
  const isPlaylistSavedOffline = Boolean(downloadedPlaylists[detail.id]);

  const playableTracks = isEffectiveOffline
    ? tracks.filter((t) => Boolean(downloadedTracks[t.id]))
    : tracks;

  const trackCoverUrls = tracks.map(
    (t) => downloadedTracks[t.id]?.localCoverUri ?? t.coverUrl
  );

  return (
    <>
      <div className="detail-hero">
        <div className="detail-cover">
          <PlaylistCoverCollage
            coverUrl={detail.coverUrl}
            coverUrls={trackCoverUrls}
            alt={detail.name}
            iconSize={44}
          />
        </div>
        <div>
          <div className="detail-kicker">
            Playlista {isPlaylistSavedOffline ? '· Offline' : ''}
          </div>
          <h2 className="detail-title">{detail.name}</h2>
          <p className="detail-meta">
            {detail.ownerUsername} · {tracks.length}{' '}
            {tracks.length === 1 ? 'utwór' : 'utworów'}
            {downloadedCount > 0 ? ` · ${downloadedCount} pobranych` : ''}
            {detail.description ? ` · ${detail.description}` : ''}
          </p>
        </div>
      </div>

      <div className="detail-actions">
        <button
          type="button"
          className="circle-play-lg"
          disabled={playableTracks.length === 0}
          title="Odtwórz wszystko"
          onClick={() => void playQueue(playableTracks, 0)}
        >
          <Play size={18} fill="currentColor" />
        </button>

        <button
          type="button"
          className={`icon-btn ${shuffle ? 'active' : ''}`}
          title="Odtwarzaj losowo"
          disabled={playableTracks.length === 0}
          onClick={() => {
            if (!shuffle) {
              toggleShuffle();
            }
            if (playableTracks.length > 0) {
              void playQueue(
                playableTracks,
                Math.floor(Math.random() * playableTracks.length)
              );
            }
          }}
        >
          <Shuffle size={19} />
        </button>

        {tracks.length > 0 && (
          <button
            type="button"
            className={`btn-secondary ${isAllDownloaded ? 'btn-offline-done' : ''}`}
            disabled={isEffectiveOffline && !isPlaylistSavedOffline}
            onClick={() => {
              if (isAllDownloaded && isPlaylistSavedOffline) {
                void removeDownloadedPlaylist(detail.id, true);
              } else {
                void downloadPlaylist(detail);
              }
            }}
          >
            {activeCount > 0 ? (
              <>
                <Download size={15} /> Pobieranie ({downloadedCount}/{tracks.length})…
              </>
            ) : isAllDownloaded ? (
              <>
                <CheckCircle2 size={15} /> Pobrano offline
              </>
            ) : (
              <>
                <Download size={15} /> Pobierz playlistę
              </>
            )}
          </button>
        )}

        {!isEffectiveOffline && (
          <button
            type="button"
            className="btn-danger"
            onClick={() => void onDeletePlaylist(detail.id)}
          >
            <Trash2 size={15} /> Usuń playlistę
          </button>
        )}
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
