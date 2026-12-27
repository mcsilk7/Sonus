import {
  formatDurationMs,
  formatProviderLabel,
  type PlaylistSummary,
  type Track,
} from '@sonus/shared';
import { Download, Heart, ListPlus, Music, Pause, Play, Trash2 } from 'lucide-react';
import { usePlayerStore } from '../lib/sonus';

interface TrackRowProps {
  track: Track;
  index: number;
  onPlay: () => void;
  onToggleLike: (track: Track) => void;
  playlists?: PlaylistSummary[];
  onAddToPlaylist?: (playlistId: string, trackId: string) => void;
  onRemoveFromPlaylist?: (trackId: string) => void;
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
  extraBadge,
}: TrackRowProps) {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const addToQueue = usePlayerStore((s) => s.addToQueue);

  const isCurrent = currentTrack?.id === track.id;

  const providerBadgeClass =
    track.sourceProvider === 'YOUTUBE'
      ? 'badge-youtube'
      : track.sourceProvider === 'SOUNDCLOUD'
        ? 'badge-soundcloud'
        : 'badge-local';

  return (
    <div className={`track-row ${isCurrent ? 'playing' : ''}`}>
      <button
        type="button"
        className="track-index-btn"
        title={isCurrent && isPlaying ? 'Pauza' : 'Odtwórz'}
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

      {track.coverUrl ? (
        <img className="track-cover" src={track.coverUrl} alt={track.title} loading="lazy" />
      ) : (
        <div className="track-cover">
          <Music size={17} />
        </div>
      )}

      <div className="track-meta" onDoubleClick={onPlay}>
        <div className="track-title">{track.title}</div>
        <div className="track-artist">
          {track.artist}
          {track.album ? ` · ${track.album}` : ''}
        </div>
      </div>

      <div className="track-right-controls">
        <span className={`badge ${providerBadgeClass}`}>
          {formatProviderLabel(track.sourceProvider)}
        </span>

        {track.cached && (
          <span title="Zapisany w cache R2" style={{ color: '#6BA36B', display: 'inline-flex' }}>
            <Download size={14} />
          </span>
        )}

        {extraBadge && <span className={`badge ${extraBadge.className}`}>{extraBadge.label}</span>}

        <button
          type="button"
          className={`icon-btn ${track.liked ? 'liked' : ''}`}
          title={track.liked ? 'Usuń z ulubionych' : 'Dodaj do ulubionych'}
          onClick={() => onToggleLike(track)}
        >
          <Heart size={16} fill={track.liked ? '#FF6A3D' : 'none'} stroke={track.liked ? '#FF6A3D' : 'currentColor'} />
        </button>

        <button
          type="button"
          className="icon-btn"
          title="Dodaj do kolejki"
          onClick={() => addToQueue(track)}
        >
          <ListPlus size={16} />
        </button>

        {playlists && playlists.length > 0 && onAddToPlaylist && (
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

        {onRemoveFromPlaylist && (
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
