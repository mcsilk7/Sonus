import { useEffect, useRef } from 'react';
import { formatDurationMs, type Track } from '@sonus/shared';
import {
  Heart,
  ListMusic,
  Loader2,
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { usePlayerStore } from '../lib/sonus';

interface PlayerBarProps {
  queueOpen: boolean;
  onToggleQueue: () => void;
  onToggleLike: (track: Track) => Promise<void>;
}

export function PlayerBar({ queueOpen, onToggleQueue, onToggleLike }: PlayerBarProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const playback = usePlayerStore((s) => s.playback);
  const resolvedAudioUrl = usePlayerStore((s) => s.resolvedAudioUrl);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoadingTrack = usePlayerStore((s) => s.isLoadingTrack);
  const positionMs = usePlayerStore((s) => s.positionMs);
  const durationMs = usePlayerStore((s) => s.durationMs);
  const volume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const queueLength = usePlayerStore((s) => s.queue.length);
  const error = usePlayerStore((s) => s.error);

  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const setIsPlaying = usePlayerStore((s) => s.setIsPlaying);
  const setProgress = usePlayerStore((s) => s.setProgress);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const previousTrack = usePlayerStore((s) => s.previousTrack);
  const handleTrackEnded = usePlayerStore((s) => s.handleTrackEnded);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const cycleRepeatMode = usePlayerStore((s) => s.cycleRepeatMode);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);

  // Sync audio source when resolvedAudioUrl changes
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }

    if (!resolvedAudioUrl) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      return;
    }

    audio.src = resolvedAudioUrl;
    audio.load();
    if (isPlaying) {
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
    }
  }, [resolvedAudioUrl]);

  // Sync play / pause state
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedAudioUrl) {
      return;
    }
    if (isPlaying) {
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      audio.pause();
    }
  }, [isPlaying, resolvedAudioUrl]);

  // Sync volume & mute
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    audio.volume = volume;
    audio.muted = isMuted;
  }, [volume, isMuted]);

  const handleSeek = (nextPositionMs: number) => {
    const audio = audioRef.current;
    if (audio && Number.isFinite(nextPositionMs)) {
      audio.currentTime = nextPositionMs / 1000;
      setProgress(nextPositionMs);
    }
  };

  const handlePreviousClick = () => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setProgress(0);
      return;
    }
    void previousTrack();
  };

  const onEnded = async () => {
    const audio = audioRef.current;
    await handleTrackEnded();
    if (repeatMode === 'ONE' && audio) {
      audio.currentTime = 0;
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
    }
  };

  const maxDuration = Math.max(durationMs, currentTrack?.durationMs ?? 0, 1);

  return (
    <footer className="player-bar">
      <audio
        ref={audioRef}
        preload="auto"
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          const dur = Number.isFinite(el.duration) ? el.duration * 1000 : undefined;
          setProgress(el.currentTime * 1000, dur);
        }}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setProgress(el.currentTime * 1000, el.duration * 1000);
          }
        }}
        onEnded={() => void onEnded()}
        onError={() => {
          setIsPlaying(false);
        }}
      />

      {/* Left: Now Playing */}
      <div className="player-now">
        {currentTrack?.coverUrl ? (
          <img className="track-cover" src={currentTrack.coverUrl} alt={currentTrack.title} />
        ) : (
          <div className="track-cover">
            <Music size={18} />
          </div>
        )}
        <div className="track-meta">
          <div className="track-title">
            {currentTrack ? currentTrack.title : 'Nic nie jest odtwarzane'}
          </div>
          <div className="track-artist">
            {error ? (
              <span style={{ color: '#fda4af' }}>{error}</span>
            ) : currentTrack ? (
              currentTrack.artist
            ) : (
              'Wybierz utwór z wyszukiwarki lub playlisty'
            )}
          </div>
        </div>
        {currentTrack && (
          <button
            type="button"
            className={`icon-btn ${currentTrack.liked ? 'liked' : ''}`}
            title={currentTrack.liked ? 'Usuń z polubionych' : 'Polub'}
            onClick={() => void onToggleLike(currentTrack)}
          >
            <Heart size={16} fill={currentTrack.liked ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>

      {/* Center: Playback Controls + Seek */}
      <div className="player-controls-col">
        <div className="player-buttons">
          <button
            type="button"
            className={`icon-btn ${shuffle ? 'active' : ''}`}
            title="Losowo"
            onClick={toggleShuffle}
            disabled={!currentTrack}
          >
            <Shuffle size={16} />
          </button>

          <button
            type="button"
            className="icon-btn"
            title="Poprzedni"
            onClick={handlePreviousClick}
            disabled={!currentTrack}
          >
            <SkipBack size={18} />
          </button>

          <button
            type="button"
            className="play-btn-circle"
            title={isPlaying ? 'Pauza' : 'Odtwórz'}
            onClick={togglePlayPause}
            disabled={!currentTrack || isLoadingTrack}
          >
            {isLoadingTrack ? (
              <Loader2 size={18} />
            ) : isPlaying ? (
              <Pause size={18} />
            ) : (
              <Play size={18} />
            )}
          </button>

          <button
            type="button"
            className="icon-btn"
            title="Następny"
            onClick={() => void nextTrack(true)}
            disabled={!currentTrack}
          >
            <SkipForward size={18} />
          </button>

          <button
            type="button"
            className={`icon-btn ${repeatMode !== 'OFF' ? 'active' : ''}`}
            title={`Powtarzanie: ${repeatMode}`}
            onClick={cycleRepeatMode}
            disabled={!currentTrack}
          >
            {repeatMode === 'ONE' ? <Repeat1 size={16} /> : <Repeat size={16} />}
          </button>
        </div>

        <div className="progress-row">
          <span className="time-label" style={{ textAlign: 'right' }}>
            {formatDurationMs(positionMs)}
          </span>
          <input
            className="range-slider"
            type="range"
            min={0}
            max={maxDuration}
            value={Math.min(positionMs, maxDuration)}
            disabled={!currentTrack || isLoadingTrack}
            onChange={(e) => handleSeek(Number(e.target.value))}
          />
          <span className="time-label">{formatDurationMs(durationMs || currentTrack?.durationMs)}</span>
        </div>
      </div>

      {/* Right: Playback Mode + Volume + Queue */}
      <div className="player-right">
        {playback && (
          <span
            className={`badge ${playback.mode === 'PRESIGNED_URL' ? 'badge-cached' : 'badge-soundcloud'}`}
            title={
              playback.mode === 'PRESIGNED_URL'
                ? 'Bezpośredni odczyt z Cloudflare R2 / MinIO (Presigned URL)'
                : 'Streaming w locie przez Spring Boot / FastAPI + cache w tle'
            }
          >
            {playback.mode === 'PRESIGNED_URL' ? 'R2 Direct' : 'Live Stream'}
          </span>
        )}

        <div className="volume-wrap">
          <button type="button" className="icon-btn" title="Wycisz" onClick={toggleMute}>
            {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <input
            className="range-slider"
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={isMuted ? 0 : volume}
            onChange={(e) => setVolume(Number(e.target.value))}
          />
        </div>

        <button
          type="button"
          className={`icon-btn ${queueOpen ? 'active' : ''}`}
          title={`Kolejka (${queueLength})`}
          onClick={onToggleQueue}
        >
          <ListMusic size={17} />
        </button>
      </div>
    </footer>
  );
}
