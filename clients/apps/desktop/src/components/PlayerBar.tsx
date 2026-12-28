import { useEffect, useRef, useState } from 'react';
import {
  formatDeviceAddress,
  formatDurationMs,
  type ConnectCommandAction,
  type ConnectReceiverStatus,
  type DiscoveredDevice,
  type RemotePlaybackState,
  type Track,
} from '@sonus/shared';
import {
  Heart,
  Laptop,
  ListMusic,
  Loader2,
  Maximize2,
  Mic2,
  Minimize2,
  MonitorSpeaker,
  Music,
  Pause,
  Play,
  RefreshCw,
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
  Wifi,
  X,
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
  connectAvailable: boolean;
  connectStatus: ConnectReceiverStatus | null;
  activeCastDevice: DiscoveredDevice | null;
  isPlayingOnPhone: boolean;
  phonePlaybackState: RemotePlaybackState | null;
  onSetDiscoverable: (enabled: boolean) => Promise<void>;
  onDisconnectController: () => Promise<void>;
  onRefreshDevices: () => Promise<void>;
  onCastToDevice: (device: DiscoveredDevice) => Promise<void>;
  onCastPause: () => Promise<void>;
  onCastResume: () => Promise<void>;
  onCastSeek: (positionMs: number) => Promise<void>;
  onCastSetVolume: (volume: number) => Promise<void>;
  onStopCasting: () => Promise<void>;
  onHandoffToPhone: () => Promise<void>;
  onReclaimFromPhone: () => Promise<void>;
  onSendPhoneCommand: (
    action: ConnectCommandAction,
    payload?: Record<string, unknown>
  ) => Promise<void>;
}

export function PlayerBar({
  queueOpen,
  isPlayerExpanded,
  onTogglePlayerExpanded,
  onOpenLyrics,
  onOpenArtist,
  onToggleQueue,
  onToggleLike,
  connectAvailable,
  connectStatus,
  activeCastDevice,
  isPlayingOnPhone,
  phonePlaybackState,
  onSetDiscoverable,
  onDisconnectController,
  onRefreshDevices,
  onCastToDevice,
  onCastPause,
  onCastResume,
  onCastSeek,
  onCastSetVolume,
  onStopCasting,
  onHandoffToPhone,
  onReclaimFromPhone,
  onSendPhoneCommand,
}: PlayerBarProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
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

  const isCastingToTv = Boolean(activeCastDevice);
  const lastForwardedUrlRef = useRef<string | null>(null);

  const displayedTrack = isPlayingOnPhone
    ? (phonePlaybackState?.currentTrack ?? currentTrack)
    : currentTrack;
  const localCoverUri = useOfflineStore((s) =>
    displayedTrack ? (s.downloadedTracks[displayedTrack.id]?.localCoverUri ?? null) : null
  );
  const displayedCoverSrc = localCoverUri ?? displayedTrack?.coverUrl ?? null;
  const isPlayingOfflineFile = Boolean(resolvedAudioUrl?.startsWith('sonus-offline://'));
  const displayedIsPlaying = isPlayingOnPhone
    ? Boolean(phonePlaybackState?.isPlaying)
    : isPlaying;
  const displayedPositionMs = isPlayingOnPhone
    ? (phonePlaybackState?.positionMs ?? 0)
    : positionMs;
  const displayedDurationMs = isPlayingOnPhone
    ? (phonePlaybackState?.durationMs || displayedTrack?.durationMs || 0)
    : (durationMs || currentTrack?.durationMs || 0);
  const displayedVolume = isPlayingOnPhone
    ? (phonePlaybackState?.volume ?? volume)
    : isMuted
      ? 0
      : volume;

  const handleSeek = (nextPositionMs: number) => {
    if (isPlayingOnPhone) {
      void onSendPhoneCommand('SEEK', { positionMs: Math.max(0, Math.round(nextPositionMs)) });
      return;
    }
    const audio = audioRef.current;
    if (audio && Number.isFinite(nextPositionMs)) {
      audio.currentTime = Math.max(0, nextPositionMs / 1000);
      setProgress(nextPositionMs);
    }
    if (isCastingToTv) {
      void onCastSeek(nextPositionMs);
    }
  };

  useEffect(() => {
    registerAudioSeekHandler((ms) => {
      const audio = audioRef.current;
      if (audio && Number.isFinite(ms)) {
        audio.currentTime = Math.max(0, ms / 1000);
        setProgress(ms);
      }
      if (activeCastDevice) {
        void onCastSeek(ms);
      }
    });
    return () => {
      registerAudioSeekHandler(null);
    };
  }, [activeCastDevice, onCastSeek, setProgress]);

  // Load local audio element (muted while casting to TV; forwarded to Phone when Phone is active player)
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

    // When the user picks a new track anywhere in Desktop while Phone is the active player,
    // forward it straight to the Phone instead of playing locally on the PC!
    if (isPlayingOnPhone) {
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
          void onSendPhoneCommand('SYNC_QUEUE', {
            queue: q,
            currentIndex: idx,
            autoPlay: true,
            positionMs: 0,
          });
          void onSendPhoneCommand('PLAY_TRACK', {
            sonusId: s.currentTrack.id,
            positionMs: 0,
            track: s.currentTrack,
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

    // If casting to a TV, automatically send the newly selected track to the TV
    if (activeCastDevice) {
      void onCastToDevice(activeCastDevice);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedAudioUrl]);

  // Ensure local <audio> stays paused whenever playback switches onto the Phone
  useEffect(() => {
    if (isPlayingOnPhone) {
      lastForwardedUrlRef.current = resolvedAudioUrl;
      audioRef.current?.pause();
    }
  }, [isPlayingOnPhone, resolvedAudioUrl]);

  // Sync play/pause both locally and on active TV
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedAudioUrl || isPlayingOnPhone) {
      return;
    }
    if (isPlaying) {
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
      if (activeCastDevice) {
        void onCastResume();
      }
    } else {
      audio.pause();
      if (activeCastDevice) {
        void onCastPause();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, resolvedAudioUrl, isPlayingOnPhone]);

  // Mute local <audio> while casting to TV or playing on Phone, and forward volume to TV
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    audio.volume = volume;
    audio.muted = isMuted || isCastingToTv || isPlayingOnPhone;
    if (isCastingToTv && !isPlayingOnPhone) {
      void onCastSetVolume(isMuted ? 0 : volume);
    }
  }, [volume, isMuted, isCastingToTv, isPlayingOnPhone, onCastSetVolume]);

  const handlePlayPauseClick = () => {
    if (isPlayingOnPhone) {
      void onSendPhoneCommand(displayedIsPlaying ? 'PAUSE' : 'RESUME');
      return;
    }
    togglePlayPause();
  };

  const handleNextClick = () => {
    if (isPlayingOnPhone) {
      void onSendPhoneCommand('NEXT');
      return;
    }
    void nextTrack(true);
  };

  const handlePreviousClick = () => {
    if (isPlayingOnPhone) {
      if (displayedPositionMs > 3000) {
        void onSendPhoneCommand('SEEK', { positionMs: 0 });
      } else {
        void onSendPhoneCommand('PREV');
      }
      return;
    }
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setProgress(0);
      if (isCastingToTv) {
        void onCastSeek(0);
      }
      return;
    }
    void previousTrack();
  };

  const handleVolumeChange = (nextVol: number) => {
    if (isPlayingOnPhone) {
      void onSendPhoneCommand('SET_VOLUME', { volume: nextVol });
      return;
    }
    setVolume(nextVol);
  };

  const handleMuteClick = () => {
    if (isPlayingOnPhone) {
      void onSendPhoneCommand('SET_VOLUME', { volume: displayedVolume > 0 ? 0 : 0.85 });
      return;
    }
    toggleMute();
  };

  const onEnded = async () => {
    if (isPlayingOnPhone) {
      return;
    }
    const audio = audioRef.current;
    await handleTrackEnded();
    if (repeatMode === 'ONE' && audio) {
      audio.currentTime = 0;
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
      if (activeCastDevice) {
        void onCastToDevice(activeCastDevice);
      }
    }
  };

  const maxDuration = Math.max(displayedDurationMs, displayedTrack?.durationMs ?? 0, 1);
  const progressPct = Math.min(100, Math.max(0, (displayedPositionMs / maxDuration) * 100));
  const volumePct = Math.round(displayedVolume * 100);

  const connectedController = connectStatus?.connectedController ?? null;
  const nearbyDevices = connectStatus?.nearbyDevices ?? [];
  const tvDevices = nearbyDevices.filter(
    (d) => d.kind === 'chromecast' || d.kind === 'dlna'
  );
  const sonusApps = nearbyDevices.filter((d) => !d.kind || d.kind === 'sonus');

  const handleOpenConnectMenu = () => {
    const next = !connectMenuOpen;
    setConnectMenuOpen(next);
    if (next && connectAvailable) {
      void onRefreshDevices();
    }
  };

  return (
    <div className="player-shell">
      {/* Banner when casting audio to a TV */}
      {activeCastDevice && (
        <div className="connect-active-bar">
          <div className="connect-active-info">
            <span className="connect-live-dot" />
            <Tv size={14} color="#FF9166" />
            <span>
              Odtwarzanie na TV: <strong>{activeCastDevice.name}</strong>
            </span>
          </div>
          <button
            type="button"
            className="connect-disconnect-btn"
            onClick={() => void onStopCasting()}
          >
            Przełącz na ten komputer
          </button>
        </div>
      )}

      {/* Banner when phone is the active player */}
      {isPlayingOnPhone && connectedController && (
        <div className="connect-active-bar">
          <div className="connect-active-info">
            <span className="connect-live-dot" />
            <Smartphone size={14} color="#FF9166" />
            <span>
              Odtwarzanie na: <strong>{connectedController.deviceName}</strong>
            </span>
          </div>
          <button
            type="button"
            className="connect-disconnect-btn"
            onClick={() => void onReclaimFromPhone()}
          >
            Przełącz na ten komputer
          </button>
        </div>
      )}

      {/* Banner when a phone is linked as a remote controller for this computer */}
      {!isPlayingOnPhone && connectedController && (
        <div className="connect-active-bar">
          <div className="connect-active-info">
            <span className="connect-live-dot" />
            <Wifi size={14} color="#FF9166" />
            <span>
              Połączono z: <strong>{connectedController.deviceName}</strong>
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="connect-disconnect-btn"
              onClick={() => void onHandoffToPhone()}
            >
              Odtwarzaj na telefonie
            </button>
            <button
              type="button"
              className="connect-disconnect-btn"
              onClick={() => void onDisconnectController()}
            >
              Rozłącz
            </button>
          </div>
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

        {/* Left: Now Playing (click cover or title to open full Desktop Player) */}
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
                {error && !isPlayingOnPhone ? (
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
              disabled={!displayedTrack}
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
              disabled={!displayedTrack || (!isPlayingOnPhone && isLoadingTrack)}
            >
              {!isPlayingOnPhone && isLoadingTrack ? (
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
              disabled={!displayedTrack}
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
                disabled={!displayedTrack || (!isPlayingOnPhone && isLoadingTrack)}
                onChange={(e) => handleSeek(Number(e.target.value))}
              />
            </div>
            <span className="time-label">
              {formatDurationMs(displayedDurationMs)}
            </span>
          </div>
        </div>

        {/* Right: Autoplay + Devices (TV & Apps in LAN) + Queue + Volume */}
        <div className="player-right">
          <button
            type="button"
            className={`autoplay-pill ${autoplayEnabled ? 'active' : ''}`}
            title={
              autoplayEnabled
                ? 'Autoplay AI włączony'
                : 'Autoplay AI wyłączony'
            }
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

          {/* Simplified Devices Bar Popover (This PC + TVs + Sonus Apps in same Wi-Fi) */}
          <div className="connect-popover-anchor">
            <button
              type="button"
              className={`icon-btn ${activeCastDevice || connectedController || connectMenuOpen ? 'active' : ''}`}
              title="Urządzenia i telewizory w sieci Wi-Fi"
              onClick={handleOpenConnectMenu}
            >
              <MonitorSpeaker size={17} />
            </button>

            {connectMenuOpen && (
              <div className="connect-popover">
                <div className="connect-popover-header">
                  <span>Odtwarzaj na</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {connectAvailable && (
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 26, height: 26 }}
                        title="Odśwież listę urządzeń w sieci"
                        onClick={() => void onRefreshDevices()}
                      >
                        <RefreshCw size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      onClick={() => setConnectMenuOpen(false)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>

                {!connectAvailable ? (
                  <p className="connect-popover-hint">
                    Wykrywanie telewizorów i urządzeń w sieci Wi-Fi działa w aplikacji desktopowej
                    Electron.
                  </p>
                ) : (
                  <>
                    {/* This computer */}
                    <button
                      type="button"
                      className={`connect-device-row ${!activeCastDevice && !isPlayingOnPhone ? 'active' : ''}`}
                      onClick={() => {
                        if (activeCastDevice) {
                          void onStopCasting();
                        } else if (isPlayingOnPhone) {
                          void onReclaimFromPhone();
                        }
                      }}
                    >
                      <div className="connect-device-icon">
                        <Laptop size={16} />
                      </div>
                      <div className="connect-device-meta">
                        <div className="connect-device-name">
                          {connectStatus?.deviceName ?? 'Ten komputer'}
                        </div>
                        <div className="connect-device-sub">
                          {!activeCastDevice && !isPlayingOnPhone
                            ? 'Odtwarza teraz lokalnie'
                            : 'Kliknij, aby przełączyć dźwięk tutaj'}
                        </div>
                      </div>
                      {!activeCastDevice && !isPlayingOnPhone && (
                        <span className="connect-online-dot" />
                      )}
                    </button>

                    {/* Smart TVs & Speakers (Google Cast + DLNA) */}
                    <div className="connect-group-label">TELEWIZORY I GŁOŚNIKI W SIECI</div>
                    {tvDevices.length === 0 ? (
                      <div className="connect-popover-hint">
                        Nie znaleziono telewizorów w sieci Wi-Fi. Upewnij się, że TV jest włączony
                        w tej samej sieci i kliknij odśwież.
                      </div>
                    ) : (
                      <div className="connect-device-list">
                        {tvDevices.map((tv) => {
                          const isActive = activeCastDevice?.id === tv.id;
                          return (
                            <button
                              key={tv.id}
                              type="button"
                              className={`connect-device-row ${isActive ? 'active' : ''}`}
                              onClick={() => {
                                if (isActive) {
                                  void onStopCasting();
                                } else {
                                  void onCastToDevice(tv);
                                }
                              }}
                            >
                              <div className="connect-device-icon">
                                <Tv size={16} />
                              </div>
                              <div className="connect-device-meta">
                                <div className="connect-device-name">{tv.name}</div>
                                <div className="connect-device-sub">
                                  {isActive
                                    ? 'Odtwarza dźwięk z Sonus'
                                    : `${tv.kind === 'chromecast' ? 'Google Cast' : 'Smart TV (DLNA)'}${tv.model ? ` · ${tv.model}` : ''}`}
                                </div>
                              </div>
                              {isActive ? (
                                <span className="connect-online-dot" />
                              ) : (
                                <span className="connect-cast-cta">Wyślij</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Sonus apps in LAN (clickable Phone player + other apps) */}
                    <div className="connect-group-label">APLIKACJE SONUS W SIECI</div>
                    {connectedController && (
                      <div
                        className={`connect-device-row ${isPlayingOnPhone ? 'active' : ''}`}
                        style={{ cursor: 'default' }}
                      >
                        <button
                          type="button"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            flex: 1,
                            minWidth: 0,
                            background: 'transparent',
                            border: 'none',
                            padding: 0,
                            color: 'inherit',
                            textAlign: 'left',
                            cursor: isPlayingOnPhone ? 'default' : 'pointer',
                          }}
                          onClick={() => {
                            if (!isPlayingOnPhone) {
                              void onHandoffToPhone();
                              setConnectMenuOpen(false);
                            }
                          }}
                        >
                          <div className="connect-device-icon">
                            <Smartphone size={16} />
                          </div>
                          <div className="connect-device-meta">
                            <div className="connect-device-name">
                              {connectedController.deviceName}
                            </div>
                            <div className="connect-device-sub">
                              {isPlayingOnPhone
                                ? 'Odtwarza teraz na telefonie'
                                : 'Kliknij, aby odtwarzać na tym telefonie'}
                            </div>
                          </div>
                        </button>
                        {isPlayingOnPhone ? (
                          <span className="connect-online-dot" />
                        ) : (
                          <button
                            type="button"
                            className="connect-cast-cta"
                            style={{ background: 'transparent', border: 'none', cursor: 'pointer' }}
                            onClick={() => {
                              void onHandoffToPhone();
                              setConnectMenuOpen(false);
                            }}
                          >
                            Przełącz
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-danger"
                          style={{ padding: '4px 8px', fontSize: 11 }}
                          onClick={() => void onDisconnectController()}
                        >
                          Rozłącz
                        </button>
                      </div>
                    )}

                    {sonusApps.length > 0 ? (
                      <div className="connect-device-list">
                        {sonusApps.map((appDev) => (
                          <div key={appDev.id} className="connect-device-row">
                            <div className="connect-device-icon">
                              <Wifi size={15} />
                            </div>
                            <div className="connect-device-meta">
                              <div className="connect-device-name">{appDev.name}</div>
                              <div className="connect-device-sub">
                                Sonus · {formatDeviceAddress(appDev.host, appDev.port)}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : !connectedController ? (
                      <div className="connect-popover-hint">
                        Inne urządzenia z Sonus w tej samej sieci Wi-Fi pojawią się tutaj
                        automatycznie ({connectStatus ? formatDeviceAddress(connectStatus.host, connectStatus.port) : ''}).
                      </div>
                    ) : null}

                    {/* Compact discoverability switch */}
                    <label className="connect-toggle-row" style={{ paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
                      <span style={{ fontSize: 12 }}>Widoczność w sieci Wi-Fi</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(connectStatus?.discoverable)}
                        className={`switch-track ${connectStatus?.discoverable ? 'on' : ''}`}
                        onClick={() =>
                          void onSetDiscoverable(!(connectStatus?.discoverable ?? false))
                        }
                      >
                        <span className="switch-knob" />
                      </button>
                    </label>
                  </>
                )}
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
