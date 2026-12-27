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
  Sparkles,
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
  const autoplayEnabled = usePlayerStore((s) => s.autoplayEnabled);
  const isFetchingAutoplay = usePlayerStore((s) => s.isFetchingAutoplay);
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
  const toggleAutoplay = usePlayerStore((s) => s.toggleAutoplay);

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
  const progressPct = Math.min(100, Math.max(0, (positionMs / maxDuration) * 100));
  const volumePct = isMuted ? 0 : Math.round(volume * 100);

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
          <img className="player-cover" src={currentTrack.coverUrl} alt={currentTrack.title} />
        ) : (
          <div className="player-cover">
            <Music size={20} />
          </div>
        )}
        <div className="track-meta" style={{ flex: 1 }}>
          <div className="track-title" style={{ fontSize: 13 }}>
            {currentTrack ? currentTrack.title : 'Nic nie jest odtwarzane'}
          </div>
          <div className="track-artist" style={{ fontSize: 12 }}>
            {error ? (
              <span style={{ color: '#e5645a' }}>{error}</span>
            ) : currentTrack ? (
              currentTrack.artist
            ) : (
              'Wybierz utwór z biblioteki'
            )}
          </div>
        </div>
        {currentTrack && (
          <button
            type="button"
            className={`icon-btn ${currentTrack.liked ? 'liked' : ''}`}
            title={currentTrack.liked ? 'Usuń z ulubionych' : 'Dodaj do ulubionych'}
            onClick={() => void onToggleLike(currentTrack)}
          >
            <Heart
              size={16}
              fill={currentTrack.liked ? '#FF6A3D' : 'none'}
              stroke="#FF6A3D"
            />
          </button>
        )}
      </div>

      {/* Center: Playback Controls + Progress */}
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
            style={{ color: '#F2F0EA' }}
            title="Poprzedni"
            onClick={handlePreviousClick}
            disabled={!currentTrack}
          >
            <SkipBack size={18} fill="currentColor" />
          </button>

          <button
            type="button"
            className="play-btn-circle"
            title={isPlaying ? 'Pauza' : 'Odtwórz'}
            onClick={togglePlayPause}
            disabled={!currentTrack || isLoadingTrack}
          >
            {isLoadingTrack ? (
              <Loader2 size={16} />
            ) : isPlaying ? (
              <Pause size={16} fill="currentColor" />
            ) : (
              <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
            )}
          </button>

          <button
            type="button"
            className="icon-btn"
            style={{ color: '#F2F0EA' }}
            title="Następny"
            onClick={() => void nextTrack(true)}
            disabled={!currentTrack}
          >
            <SkipForward size={18} fill="currentColor" />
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
          <div className="progress-track-wrap">
            <div className="progress-track-bg">
              <div className="progress-track-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <input
              className="range-overlay"
              type="range"
              min={0}
              max={maxDuration}
              value={Math.min(positionMs, maxDuration)}
              disabled={!currentTrack || isLoadingTrack}
              onChange={(e) => handleSeek(Number(e.target.value))}
            />
          </div>
          <span className="time-label">
            {formatDurationMs(durationMs || currentTrack?.durationMs)}
          </span>
        </div>
      </div>

      {/* Right: Autoplay + Mode + Queue + Volume */}
      <div className="player-right">
        <button
          type="button"
          className={`autoplay-pill ${autoplayEnabled ? 'active' : ''}`}
          title={
            autoplayEnabled
              ? 'Autoplay AI włączony — automatycznie dobiera kolejne utwory na końcu kolejki'
              : 'Autoplay AI wyłączony — kliknij, aby włączyć'
          }
          onClick={toggleAutoplay}
        >
          <Sparkles size={13} />
          <span>{isFetchingAutoplay ? 'AI…' : 'Autoplay'}</span>
        </button>

        {playback && (
          <span
            className={`badge ${playback.mode === 'PRESIGNED_URL' ? 'badge-cached' : 'badge-soundcloud'}`}
            title={
              playback.mode === 'PRESIGNED_URL'
                ? 'Bezpośredni odczyt z R2 / MinIO'
                : 'Streaming na żywo przez Spring Boot / FastAPI'
            }
          >
            {playback.mode === 'PRESIGNED_URL' ? 'R2' : 'Stream'}
          </span>
        )}

        <button
          type="button"
          className={`icon-btn ${queueOpen ? 'active' : ''}`}
          title={`Kolejka (${queueLength})`}
          onClick={onToggleQueue}
        >
          <ListMusic size={17} />
        </button>

        <div className="volume-wrap">
          <button type="button" className="icon-btn" title="Wycisz" onClick={toggleMute}>
            {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <div className="progress-track-wrap volume-slider-box">
            <div className="progress-track-bg">
              <div className="progress-track-fill volume" style={{ width: `${volumePct}%` }} />
            </div>
            <input
              className="range-overlay"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              onChange={(e) => setVolume(Number(e.target.value))}
            />
          </div>
        </div>
      </div>
    </footer>
  );
}
