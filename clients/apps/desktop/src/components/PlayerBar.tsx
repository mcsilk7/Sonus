import { useEffect, useRef, useState } from 'react';
import {
  formatDurationMs,
  type ConnectCommandAction,
  type ConnectDevice,
  type PlaybackStateSnapshot,
  type Track,
} from '@sonus/shared';
import {
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  Mic2,
  Minimize2,
  MonitorSpeaker,
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  Tv,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  consumePendingSeekAfterLoad,
  registerAudioSeekHandler,
} from '../lib/audioBridge';
import { playerStore, useOfflineStore, usePlayerStore } from '../lib/sonus';

interface PlayerBarProps {
  queueOpen: boolean;
  isPlayerExpanded: boolean;
  onTogglePlayerExpanded: () => void;
  onOpenLyrics: () => void;
  onOpenArtist?: (browseId: string) => void;
  onToggleQueue: () => void;
  onToggleLike: (track: Track) => Promise<void>;
  connectDevices: ConnectDevice[];
  activeConnectDevice: ConnectDevice | null;
  isRemoteMode: boolean;
  remotePlaybackState: PlaybackStateSnapshot | null;
  onSelectDevice: (device: ConnectDevice) => Promise<void>;
  onRefreshDevices: () => Promise<void>;
  onSendRemoteCommand: (
    action: ConnectCommandAction,
    payload?: Record<string, unknown>
  ) => Promise<void>;
  onReclaimToThisDevice: () => Promise<void>;
}

function DeviceOutlineIcon({ type }: { type: ConnectDevice['type'] }) {
  if (type === 'SONUS_MOBILE') {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <rect x="7" y="3" width="10" height="18" rx="2.2" />
      </svg>
    );
  }
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <line x1="9" y1="20" x2="15" y2="20" />
    </svg>
  );
}

export function PlayerBar({
  queueOpen,
  isPlayerExpanded,
  onTogglePlayerExpanded,
  onOpenLyrics,
  onOpenArtist,
  onToggleQueue,
  onToggleLike,
  connectDevices,
  activeConnectDevice,
  isRemoteMode,
  remotePlaybackState,
  onSelectDevice,
  onRefreshDevices,
  onSendRemoteCommand,
  onReclaimToThisDevice,
}: PlayerBarProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [connectMenuOpen, setConnectMenuOpen] = useState(false);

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

  const isCastTv =
    activeConnectDevice?.type === 'CHROMECAST' || activeConnectDevice?.type === 'DLNA';
  const useRemoteSnapshot = isRemoteMode && !isCastTv;
  const lastForwardedUrlRef = useRef<string | null>(null);

  const displayedTrack = useRemoteSnapshot
    ? (remotePlaybackState?.currentTrack ?? currentTrack)
    : currentTrack;
  const localCoverUri = useOfflineStore((s) =>
    displayedTrack ? (s.downloadedTracks[displayedTrack.id]?.localCoverUri ?? null) : null
  );
  const displayedCoverSrc = localCoverUri ?? displayedTrack?.coverUrl ?? null;
  const isPlayingOfflineFile = Boolean(
    !isRemoteMode && resolvedAudioUrl?.startsWith('sonus-offline://')
  );
  const displayedIsPlaying = useRemoteSnapshot
    ? Boolean(remotePlaybackState?.isPlaying)
    : isPlaying;
  const displayedPositionMs = useRemoteSnapshot
    ? (remotePlaybackState?.positionMs ?? 0)
    : positionMs;
  const displayedDurationMs = useRemoteSnapshot
    ? (remotePlaybackState?.durationMs || displayedTrack?.durationMs || 0)
    : (durationMs || currentTrack?.durationMs || 0);
  const displayedVolume = useRemoteSnapshot
    ? (remotePlaybackState?.volume ?? volume)
    : isMuted
      ? 0
      : volume;

  // Close "Odtwarzaj na" popover on outside click or Escape
  useEffect(() => {
    if (!connectMenuOpen) {
      return;
    }
    const handlePointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setConnectMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConnectMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [connectMenuOpen]);

  const handleSeek = (nextPositionMs: number) => {
    const clamped = Math.max(0, Math.round(nextPositionMs));
    if (isRemoteMode) {
      void onSendRemoteCommand('SEEK', { positionMs: clamped });
      return;
    }
    const audio = audioRef.current;
    if (audio && Number.isFinite(clamped)) {
      audio.currentTime = clamped / 1000;
      setProgress(clamped);
    }
  };

  useEffect(() => {
    registerAudioSeekHandler((ms) => {
      const clamped = Math.max(0, Math.round(ms));
      if (isRemoteMode) {
        void onSendRemoteCommand('SEEK', { positionMs: clamped });
        return;
      }
      const audio = audioRef.current;
      if (audio && Number.isFinite(clamped)) {
        audio.currentTime = clamped / 1000;
        setProgress(clamped);
      }
    });
    return () => {
      registerAudioSeekHandler(null);
    };
  }, [isRemoteMode, onSendRemoteCommand, setProgress]);

  // Load local audio element (never plays locally when in remote mode)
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

    // If user picks a track on Desktop while playing on Phone/TV -> forward to active device
    if (isRemoteMode) {
      audio.pause();
      if (lastForwardedUrlRef.current !== resolvedAudioUrl) {
        lastForwardedUrlRef.current = resolvedAudioUrl;
        const s = playerStore.getState();
        if (s.currentTrack) {
          const q = s.queue.length > 0 ? s.queue : [s.currentTrack];
          const idx = Math.max(
            0,
            s.currentIndex >= 0
              ? s.currentIndex
              : q.findIndex((t) => t.id === s.currentTrack?.id)
          );
          s.setIsPlaying(false);
          if (!isCastTv) {
            void onSendRemoteCommand('SYNC_QUEUE', { queue: q, currentIndex: idx });
          }
          void onSendRemoteCommand('PLAY_TRACK', {
            trackId: s.currentTrack.id,
            positionMs: 0,
            track: s.currentTrack,
            queue: q,
          });
        }
      }
      return;
    }

    lastForwardedUrlRef.current = resolvedAudioUrl;
    audio.src = resolvedAudioUrl;
    audio.load();
    if (isPlaying) {
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedAudioUrl]);

  // Ensure local <audio> stays paused whenever playback switches to another device
  useEffect(() => {
    if (isRemoteMode) {
      lastForwardedUrlRef.current = resolvedAudioUrl;
      audioRef.current?.pause();
    }
  }, [isRemoteMode, resolvedAudioUrl]);

  // Sync play/pause locally
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedAudioUrl || isRemoteMode) {
      return;
    }
    if (isPlaying) {
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      audio.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, resolvedAudioUrl, isRemoteMode]);

  // Keep local <audio> volume & mute in sync
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    audio.volume = volume;
    audio.muted = isMuted || isRemoteMode;
  }, [volume, isMuted, isRemoteMode]);

  const handlePlayPauseClick = () => {
    if (isRemoteMode) {
      void onSendRemoteCommand(displayedIsPlaying ? 'PAUSE' : 'RESUME');
      return;
    }
    togglePlayPause();
  };

  const handleNextClick = () => {
    if (isRemoteMode) {
      void onSendRemoteCommand('NEXT');
      return;
    }
    void nextTrack(true);
  };

  const handlePreviousClick = () => {
    if (isRemoteMode) {
      if (displayedPositionMs > 3000) {
        void onSendRemoteCommand('SEEK', { positionMs: 0 });
      } else {
        void onSendRemoteCommand('PREV');
      }
      return;
    }
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setProgress(0);
      return;
    }
    void previousTrack();
  };

  const handleVolumeChange = (nextVol: number) => {
    if (isRemoteMode) {
      void onSendRemoteCommand('SET_VOLUME', { volume: nextVol });
      return;
    }
    setVolume(nextVol);
  };

  const handleMuteClick = () => {
    if (isRemoteMode) {
      void onSendRemoteCommand('SET_VOLUME', { volume: displayedVolume > 0 ? 0 : 0.85 });
      return;
    }
    toggleMute();
  };

  const onEnded = async () => {
    if (isRemoteMode) {
      return;
    }
    const audio = audioRef.current;
    await handleTrackEnded();
    if (repeatMode === 'ONE' && audio) {
      audio.currentTime = 0;
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
    }
  };

  const maxDuration = Math.max(displayedDurationMs, displayedTrack?.durationMs ?? 0, 1);
  const progressPct = Math.min(100, Math.max(0, (displayedPositionMs / maxDuration) * 100));
  const volumePct = Math.round(displayedVolume * 100);

  const handleOpenConnectMenu = () => {
    const next = !connectMenuOpen;
    setConnectMenuOpen(next);
    if (next) {
      void onRefreshDevices();
    }
  };

  return (
    <div className="player-shell">
      {isRemoteMode && activeConnectDevice && (
        <div className="connect-active-bar">
          <div className="connect-active-info">
            <span className="connect-live-dot" />
            {activeConnectDevice.type === 'SONUS_MOBILE' ? (
              <Smartphone size={14} color="#FF9166" />
            ) : (
              <Tv size={14} color="#FF9166" />
            )}
            <span>
              Odtwarzanie na: <strong>{activeConnectDevice.deviceName}</strong>
            </span>
          </div>
          <button
            type="button"
            className="connect-disconnect-btn"
            onClick={() => void onReclaimToThisDevice()}
          >
            Przełącz na ten komputer
          </button>
        </div>
      )}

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
            const pendingMs = consumePendingSeekAfterLoad();
            if (pendingMs !== null && pendingMs > 0) {
              const targetSec =
                Number.isFinite(el.duration) && el.duration > 0
                  ? Math.min(pendingMs / 1000, Math.max(0, el.duration - 0.5))
                  : pendingMs / 1000;
              el.currentTime = targetSec;
            }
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
          <button
            type="button"
            className="player-now-trigger"
            title={isPlayerExpanded ? 'Zamknij pełny odtwarzacz' : 'Otwórz pełny odtwarzacz'}
            onClick={onTogglePlayerExpanded}
          >
            {displayedCoverSrc ? (
              <img
                className="player-cover"
                src={displayedCoverSrc}
                alt={displayedTrack?.title ?? 'Okładka'}
              />
            ) : (
              <div className="player-cover">
                <Music size={20} />
              </div>
            )}
            <div className="track-meta" style={{ flex: 1 }}>
              <div className="track-title" style={{ fontSize: 13 }}>
                {displayedTrack ? displayedTrack.title : 'Nic nie jest odtwarzane'}
              </div>
              <div className="track-artist" style={{ fontSize: 12 }}>
                {error && !isRemoteMode ? (
                  <span style={{ color: '#e5645a' }}>{error}</span>
                ) : displayedTrack ? (
                  displayedTrack.artistBrowseId && onOpenArtist ? (
                    <span
                      role="link"
                      tabIndex={0}
                      className="link-inline"
                      style={{ color: 'inherit', fontSize: 12 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenArtist(displayedTrack.artistBrowseId!);
                      }}
                    >
                      {displayedTrack.artist}
                    </span>
                  ) : (
                    displayedTrack.artist
                  )
                ) : (
                  'Wybierz utwór z biblioteki'
                )}
              </div>
            </div>
          </button>
          {displayedTrack && (
            <button
              type="button"
              className={`icon-btn ${displayedTrack.liked ? 'liked' : ''}`}
              title={displayedTrack.liked ? 'Usuń z ulubionych' : 'Dodaj do ulubionych'}
              onClick={() => void onToggleLike(displayedTrack)}
            >
              <Heart
                size={16}
                fill={displayedTrack.liked ? '#FF6A3D' : 'none'}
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
              disabled={!displayedTrack || isRemoteMode}
            >
              <Shuffle size={16} />
            </button>

            <button
              type="button"
              className="icon-btn"
              style={{ color: '#F2F0EA' }}
              title="Poprzedni"
              onClick={handlePreviousClick}
              disabled={!displayedTrack}
            >
              <SkipBack size={18} fill="currentColor" />
            </button>

            <button
              type="button"
              className="play-btn-circle"
              title={displayedIsPlaying ? 'Pauza' : 'Odtwórz'}
              onClick={handlePlayPauseClick}
              disabled={!displayedTrack || (!isRemoteMode && isLoadingTrack)}
            >
              {!isRemoteMode && isLoadingTrack ? (
                <Loader2 size={16} />
              ) : displayedIsPlaying ? (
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
              onClick={handleNextClick}
              disabled={!displayedTrack}
            >
              <SkipForward size={18} fill="currentColor" />
            </button>

            <button
              type="button"
              className={`icon-btn ${repeatMode !== 'OFF' ? 'active' : ''}`}
              title={`Powtarzanie: ${repeatMode}`}
              onClick={cycleRepeatMode}
              disabled={!displayedTrack || isRemoteMode}
            >
              {repeatMode === 'ONE' ? <Repeat1 size={16} /> : <Repeat size={16} />}
            </button>
          </div>

          <div className="progress-row">
            <span className="time-label" style={{ textAlign: 'right' }}>
              {formatDurationMs(displayedPositionMs)}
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
                value={Math.min(displayedPositionMs, maxDuration)}
                disabled={!displayedTrack || (!isRemoteMode && isLoadingTrack)}
                onChange={(e) => handleSeek(Number(e.target.value))}
              />
            </div>
            <span className="time-label">{formatDurationMs(displayedDurationMs)}</span>
          </div>
        </div>

        {/* Right: Autoplay + Odtwarzaj na + Lyrics + Queue + Volume */}
        <div className="player-right">
          <button
            type="button"
            className={`autoplay-pill ${autoplayEnabled ? 'active' : ''}`}
            title={autoplayEnabled ? 'Autoplay AI włączony' : 'Autoplay AI wyłączony'}
            onClick={toggleAutoplay}
          >
            <Sparkles size={13} />
            <span>{isFetchingAutoplay ? 'AI…' : 'Autoplay'}</span>
          </button>

          {playback && (
            <span
              className={`badge ${
                isPlayingOfflineFile || playback.mode === 'PRESIGNED_URL'
                  ? 'badge-cached'
                  : 'badge-soundcloud'
              }`}
            >
              {isPlayingOfflineFile
                ? 'Offline'
                : playback.mode === 'PRESIGNED_URL'
                  ? 'R2'
                  : 'Stream'}
            </span>
          )}

          {/* Minimal "Odtwarzaj na" Popover */}
          <div className="connect-popover-anchor" ref={popoverRef}>
            <button
              type="button"
              className={`icon-btn ${isRemoteMode || connectMenuOpen ? 'active' : ''}`}
              title="Odtwarzaj na"
              onClick={handleOpenConnectMenu}
            >
              <MonitorSpeaker size={17} />
            </button>

            {connectMenuOpen && (
              <div className="connect-popover" role="dialog" aria-label="Odtwarzaj na">
                <div className="connect-popover-handle" />
                <div className="connect-popover-title">Odtwarzaj na</div>

                <div className="connect-device-list">
                  {connectDevices.map((device, index) => {
                    const displayName = device.isCurrentDevice
                      ? 'Ten komputer'
                      : device.deviceName;
                    const subtitle = device.isActive
                      ? 'Odtwarza teraz'
                      : 'Dostępne w sieci Wi-Fi';
                    return (
                      <button
                        key={device.deviceId}
                        type="button"
                        className={`connect-device-row ${
                          index < connectDevices.length - 1 ? 'with-divider' : ''
                        }`}
                        onClick={() => {
                          void onSelectDevice(device);
                          setConnectMenuOpen(false);
                        }}
                      >
                        <div className="connect-device-icon">
                          <DeviceOutlineIcon type={device.type} />
                        </div>
                        <div className="connect-device-meta">
                          <div className="connect-device-name">{displayName}</div>
                          <div className="connect-device-sub">{subtitle}</div>
                        </div>
                        {device.isActive && <span className="connect-online-dot" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className="icon-btn"
            title="Tekst piosenki (LRC)"
            disabled={!displayedTrack}
            onClick={onOpenLyrics}
          >
            <Mic2 size={16} />
          </button>

          <button
            type="button"
            className={`icon-btn ${queueOpen ? 'active' : ''}`}
            title={`Kolejka (${queueLength})`}
            onClick={onToggleQueue}
          >
            <ListMusic size={17} />
          </button>

          <button
            type="button"
            className={`icon-btn ${isPlayerExpanded ? 'active' : ''}`}
            title={isPlayerExpanded ? 'Zwiń odtwarzacz' : 'Pełny ekran odtwarzacza'}
            onClick={onTogglePlayerExpanded}
          >
            {isPlayerExpanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>

          <div className="volume-wrap">
            <button type="button" className="icon-btn" title="Wycisz" onClick={handleMuteClick}>
              {displayedVolume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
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
                value={displayedVolume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
              />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
