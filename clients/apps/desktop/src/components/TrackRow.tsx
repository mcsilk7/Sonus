import {
  formatDurationMs,
  formatProviderLabel,
  type PlaylistSummary,
  type Track,
} from '@sonus/shared';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Heart,
  ListPlus,
  Music,
  Pause,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { useOfflineStore, usePlayerStore } from '../lib/sonus';

interface TrackRowProps {
  track: Track;
  index: number;
  onPlay: () => void;
  onToggleLike: (track: Track) => void;
  playlists?: PlaylistSummary[];
  onAddToPlaylist?: (playlistId: string, trackId: string) => void;
  onRemoveFromPlaylist?: (trackId: string) => void;
  onOpenArtist?: () => void;
  onOpenAlbum?: () => void;
  extraBadge?: { label: string; className: string } | null;
}

export function TrackRow({
  track,
  index,
  onPlay,
  onToggleLike,
  playlists,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  onOpenArtist,
  onOpenAlbum,
  extraBadge,
}: TrackRowProps) {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const addToQueue = usePlayerStore((s) => s.addToQueue);

  const downloadedRecord = useOfflineStore((s) => s.downloadedTracks[track.id]);
  const downloadTask = useOfflineStore((s) => s.downloadQueue[track.id]);
  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);
  const downloadTrack = useOfflineStore((s) => s.downloadTrack);
  const cancelDownload = useOfflineStore((s) => s.cancelDownload);
  const removeDownloadedTrack = useOfflineStore((s) => s.removeDownloadedTrack);

  const isEffectiveOffline = !isOnline || manualOfflineMode;
  const isDownloaded = Boolean(downloadedRecord);
  const isUnavailableOffline = isEffectiveOffline && !isDownloaded;
  const isCurrent = currentTrack?.id === track.id;

  const coverSrc = downloadedRecord?.localCoverUri ?? track.coverUrl;

  const providerBadgeClass =
    track.sourceProvider === 'YOUTUBE'
      ? 'badge-youtube'
      : track.sourceProvider === 'SOUNDCLOUD'
        ? 'badge-soundcloud'
        : 'badge-local';

  const handleDownloadClick = () => {
    if (isDownloaded) {
      void removeDownloadedTrack(track.id);
      return;
    }
    if (downloadTask && (downloadTask.status === 'queued' || downloadTask.status === 'downloading')) {
      void cancelDownload(track.id);
      return;
    }
    void downloadTrack(track);
  };

  return (
    <div
      className={`track-row ${isCurrent ? 'playing' : ''} ${
        isUnavailableOffline ? 'offline-unavailable' : ''
      }`}
    >
      <button
        type="button"
        className="track-index-btn"
        disabled={isUnavailableOffline}
        title={
          isUnavailableOffline
            ? 'Niedostępny w trybie offline'
            : isCurrent && isPlaying
              ? 'Pauza'
              : 'Odtwórz'
        }
        onClick={() => (isCurrent ? togglePlayPause() : onPlay())}
      >
        {isCurrent && isPlaying ? (
          <Pause size={15} />
        ) : isCurrent ? (
          <Play size={15} fill="currentColor" />
        ) : (
          <span>{index + 1}</span>
        )}
      </button>

      {coverSrc ? (
        <img className="track-cover" src={coverSrc} alt={track.title} loading="lazy" />
      ) : (
        <div className="track-cover">
          <Music size={17} />
        </div>
      )}

      <div
        className="track-meta"
        onDoubleClick={() => {
          if (!isUnavailableOffline) {
            onPlay();
          }
        }}
      >
        <div className="track-title" title={track.title}>
          {track.title}
        </div>
        <div className="track-artist">
          {onOpenArtist ? (
            <button
              type="button"
              className="link-inline"
              onClick={(e) => {
                e.stopPropagation();
                onOpenArtist();
              }}
            >
              {track.artist}
            </button>
          ) : (
            track.artist
          )}
          {track.album ? (
            <>
              {' · '}
              {onOpenAlbum ? (
                <button
                  type="button"
                  className="link-inline"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenAlbum();
                  }}
                >
                  {track.album}
                </button>
              ) : (
                track.album
              )}
            </>
          ) : null}
        </div>
      </div>

      <div className="track-right-controls">
        <span className={`badge ${providerBadgeClass}`}>
          {formatProviderLabel(track.sourceProvider)}
        </span>

        {extraBadge && <span className={`badge ${extraBadge.className}`}>{extraBadge.label}</span>}

        {/* Offline download / progress / delete button */}
        {downloadTask &&
        (downloadTask.status === 'queued' || downloadTask.status === 'downloading') ? (
          <button
            type="button"
            className="download-progress-pill"
            title="Kliknij, aby anulować pobieranie"
            onClick={handleDownloadClick}
          >
            <span>
              {downloadTask.status === 'queued' ? 'Kolejka' : `${downloadTask.progress}%`}
            </span>
            <X size={12} />
          </button>
        ) : downloadTask?.status === 'failed' ? (
          <button
            type="button"
            className="icon-btn"
            style={{ color: 'var(--danger)' }}
            title={`Błąd pobierania: ${downloadTask.error ?? 'spróbuj ponownie'}`}
            disabled={isEffectiveOffline}
            onClick={() => void downloadTrack(track)}
          >
            <AlertCircle size={16} />
          </button>
        ) : isDownloaded ? (
          <button
            type="button"
            className="icon-btn"
            style={{ color: 'var(--success)' }}
            title="Pobrano offline (kliknij, aby usunąć z dysku)"
            onClick={handleDownloadClick}
          >
            <CheckCircle2 size={16} />
          </button>
        ) : (
          <button
            type="button"
            className="icon-btn"
            title={
              isEffectiveOffline
                ? 'Wyłącz Tryb Offline, aby pobierać utwory'
                : 'Pobierz do odtwarzania offline'
            }
            disabled={isEffectiveOffline}
            onClick={handleDownloadClick}
          >
            <Download size={15} />
          </button>
        )}

        <button
          type="button"
          className={`icon-btn ${track.liked ? 'liked' : ''}`}
          title={track.liked ? 'Usuń z ulubionych' : 'Dodaj do ulubionych'}
          disabled={isEffectiveOffline}
          onClick={() => onToggleLike(track)}
        >
          <Heart
            size={16}
            fill={track.liked ? '#FF6A3D' : 'none'}
            stroke={track.liked ? '#FF6A3D' : 'currentColor'}
          />
        </button>

        <button
          type="button"
          className="icon-btn"
          title="Dodaj do kolejki"
          disabled={isUnavailableOffline}
          onClick={() => addToQueue(track)}
        >
          <ListPlus size={16} />
        </button>

        {!isEffectiveOffline && playlists && playlists.length > 0 && onAddToPlaylist && (
          <select
            className="playlist-select"
            aria-label="Dodaj do playlisty"
            defaultValue=""
            onChange={(e) => {
              const pid = e.target.value;
              if (pid) {
                onAddToPlaylist(pid, track.id);
                e.target.value = '';
              }
            }}
          >
            <option value="">+ Playlista</option>
            {playlists.map((pl) => (
              <option key={pl.id} value={pl.id}>
                {pl.name}
              </option>
            ))}
          </select>
        )}

        {!isEffectiveOffline && onRemoveFromPlaylist && (
          <button
            type="button"
            className="icon-btn"
            title="Usuń z playlisty"
            onClick={() => onRemoveFromPlaylist(track.id)}
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>

      <span className="track-duration">{formatDurationMs(track.durationMs)}</span>
    </div>
  );
}
