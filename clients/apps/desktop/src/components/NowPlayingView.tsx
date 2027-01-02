import { useEffect, useState } from 'react';
import {
  computeInterpolatedPositionMs,
  formatDurationMs,
  formatProviderLabel,
  type ConnectCommandAction,
  type ConnectDevice,
  type ConnectSessionState,
  type Track,
} from '@sonus/shared';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Heart,
  Laptop,
  ListMusic,
  Loader2,
  Mic2,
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
  X,
} from 'lucide-react';
import { requestImmediateAudioSeek } from '../lib/audioBridge';
import { useOfflineStore, usePlayerStore } from '../lib/sonus';
import { LyricsPanel } from './LyricsPanel';

interface NowPlayingViewProps {
  initialTab?: 'queue' | 'lyrics';
  activeConnectDevice: ConnectDevice | null;
  isRemoteMode: boolean;
  remotePlaybackState: ConnectSessionState | null;
  onBack: () => void;
  onToggleLike: (track: Track) => Promise<void>;
  onReclaimToThisDevice: () => Promise<void>;
  onSendRemoteCommand: (
    action: ConnectCommandAction,
    payload?: Record<string, unknown>
  ) => Promise<void>;
  onGoToLibrary: () => void;
  onOpenArtist?: (browseId: string) => void;
  onOpenAlbum?: (browseId: string) => void;
}

export function NowPlayingView({
  initialTab = 'queue',
  activeConnectDevice,
  isRemoteMode,
  remotePlaybackState,
  onBack,
  onToggleLike,
  onReclaimToThisDevice,
  onSendRemoteCommand,
  onGoToLibrary,
  onOpenArtist,
  onOpenAlbum,
}: NowPlayingViewProps) {
  const [rightTab, setRightTab] = useState<'queue' | 'lyrics'>(initialTab);

  useEffect(() => {
    setRightTab(initialTab);
  }, [initialTab]);
  const localCurrentTrack = usePlayerStore((s) => s.currentTrack);
  const localQueue = usePlayerStore((s) => s.queue);
  const localCurrentIndex = usePlayerStore((s) => s.currentIndex);
  const localIsPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoadingTrack = usePlayerStore((s) => s.isLoadingTrack);
  const localPositionMs = usePlayerStore((s) => s.positionMs);
  const localDurationMs = usePlayerStore((s) => s.durationMs);
  const localVolume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const autoplayEnabled = usePlayerStore((s) => s.autoplayEnabled);
  const isFetchingAutoplay = usePlayerStore((s) => s.isFetchingAutoplay);
  const playback = usePlayerStore((s) => s.playback);
  const resolvedAudioUrl = usePlayerStore((s) => s.resolvedAudioUrl);
  const error = usePlayerStore((s) => s.error);

  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const previousTrack = usePlayerStore((s) => s.previousTrack);
  const playIndex = usePlayerStore((s) => s.playIndex);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const cycleRepeatMode = usePlayerStore((s) => s.cycleRepeatMode);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const toggleAutoplay = usePlayerStore((s) => s.toggleAutoplay);

  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);
  const downloadedTracks = useOfflineStore((s) => s.downloadedTracks);
  const downloadQueue = useOfflineStore((s) => s.downloadQueue);
  const downloadTrack = useOfflineStore((s) => s.downloadTrack);
  const cancelDownload = useOfflineStore((s) => s.cancelDownload);
  const removeDownloadedTrack = useOfflineStore((s) => s.removeDownloadedTrack);

  const isEffectiveOffline = !isOnline || manualOfflineMode;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);

  const [interpolatedRemotePosMs, setInterpolatedRemotePosMs] = useState(0);

  useEffect(() => {
    if (!isRemoteMode || !remotePlaybackState) {
      setInterpolatedRemotePosMs(0);
      return;
    }
    setInterpolatedRemotePosMs(computeInterpolatedPositionMs(remotePlaybackState));
    if (!remotePlaybackState.isPlaying) {
      return;
    }
    const timer = window.setInterval(() => {
      setInterpolatedRemotePosMs(computeInterpolatedPositionMs(remotePlaybackState));
    }, 250);
    return () => window.clearInterval(timer);
  }, [isRemoteMode, remotePlaybackState]);

  const currentTrack = isRemoteMode
    ? (remotePlaybackState?.currentTrack ?? localCurrentTrack)
    : localCurrentTrack;
  const isPlaying = isRemoteMode
    ? Boolean(remotePlaybackState?.isPlaying)
    : localIsPlaying;
  const positionMs = isRemoteMode ? interpolatedRemotePosMs : localPositionMs;
  const durationMs = isRemoteMode
    ? (remotePlaybackState?.durationMs || currentTrack?.durationMs || 0)
    : (localDurationMs || localCurrentTrack?.durationMs || 0);
  const volume = isRemoteMode
    ? (remotePlaybackState?.volume ?? localVolume)
    : isMuted
      ? 0
      : localVolume;
  const queue = isRemoteMode
    ? (remotePlaybackState?.queue ?? localQueue)
    : localQueue;
  const currentIndex = isRemoteMode
    ? (remotePlaybackState?.currentIndex ?? localCurrentIndex)
    : localCurrentIndex;

  const isDownloaded = currentTrack ? Boolean(downloadedTracks[currentTrack.id]) : false;
  const downloadTask = currentTrack ? downloadQueue[currentTrack.id] : undefined;
  const coverSrc = currentTrack
    ? (downloadedTracks[currentTrack.id]?.localCoverUri ?? currentTrack.coverUrl)
    : null;
  const isPlayingOfflineFile = Boolean(
    !isRemoteMode && resolvedAudioUrl?.startsWith('sonus-offline://')
  );

  const maxDuration = Math.max(durationMs, currentTrack?.durationMs ?? 0, 1);
  const progressPct = Math.min(100, Math.max(0, (positionMs / maxDuration) * 100));
  const volumePct = Math.round(volume * 100);

  const handlePlayPause = () => {
    if (isRemoteMode) {
      void onSendRemoteCommand(isPlaying ? 'PAUSE' : 'PLAY');
      return;
    }
    togglePlayPause();
  };

  const handleNext = () => {
    if (isRemoteMode) {
      void onSendRemoteCommand('NEXT');
      return;
    }
    void nextTrack(true);
  };

  const handlePrev = () => {
    if (isRemoteMode) {
      if (positionMs > 3000) {
        void onSendRemoteCommand('SEEK', { positionMs: 0 });
      } else {
        void onSendRemoteCommand('PREV');
      }
      return;
    }
    if (positionMs > 3000) {
      requestImmediateAudioSeek(0);
      return;
    }
    void previousTrack();
  };

  const handleSeek = (nextMs: number) => {
    const clamped = Math.max(0, Math.round(nextMs));
    if (isRemoteMode) {
      void onSendRemoteCommand('SEEK', { positionMs: clamped });
      return;
    }
    requestImmediateAudioSeek(clamped);
  };

  const handleVolumeChange = (nextVol: number) => {
    if (isRemoteMode) {
      void onSendRemoteCommand('SET_VOLUME', { volume: nextVol });
      return;
    }
    setVolume(nextVol);
  };

  const handleMuteToggle = () => {
    if (isRemoteMode) {
      void onSendRemoteCommand('SET_VOLUME', { volume: volume > 0 ? 0 : 0.85 });
      return;
    }
    toggleMute();
  };

  const handleDownloadClick = () => {
    if (!currentTrack) {
      return;
    }
    if (isDownloaded) {
      void removeDownloadedTrack(currentTrack.id);
      return;
    }
    if (
      downloadTask &&
      (downloadTask.status === 'queued' || downloadTask.status === 'downloading')
    ) {
      void cancelDownload(currentTrack.id);
      return;
    }
    void downloadTrack(currentTrack);
  };

  const handleSelectQueueItem = (track: Track, idx: number) => {
    if (isRemoteMode) {
      void onSendRemoteCommand('SET_QUEUE', {
        queue,
        currentIndex: idx,
        currentTrackId: track.id,
        currentTrack: track,
        positionMs: 0,
        isPlaying: true,
      });
      return;
    }
    void playIndex(idx, true);
  };

  if (!currentTrack) {
    return (
      <div className="now-playing-page">
        <div className="now-playing-topbar">
          <button type="button" className="btn-secondary" onClick={onBack}>
            <ArrowLeft size={15} /> Wróć
          </button>
          <span className="now-playing-kicker">ODTWARZACZ</span>
          <span style={{ width: 76 }} />
        </div>

        <div className="empty-state" style={{ marginTop: 48 }}>
          <div className="now-playing-empty-art">
            <Music size={56} />
          </div>
          <h3>Nic nie jest teraz odtwarzane</h3>
          <p>Wybierz dowolny utwór ze Startu, Biblioteki lub zakładki Pobrane.</p>
          <button
            type="button"
            className="btn-primary"
            style={{ width: 'auto', marginTop: 14, padding: '10px 22px', borderRadius: 999 }}
            onClick={onGoToLibrary}
          >
            Przejdź do Biblioteki
          </button>
        </div>
      </div>
    );
  }

  const upNext = queue
    .map((track, idx) => ({ track, idx }))
    .filter(({ idx }) => idx > currentIndex);

  return (
    <div className="now-playing-page">
      <div className="now-playing-topbar">
        <button type="button" className="btn-secondary" onClick={onBack}>
          <ArrowLeft size={15} /> Wróć
        </button>

        <div className="now-playing-badges">
          <span className="badge badge-local">
            {formatProviderLabel(currentTrack.sourceProvider)}
          </span>
          {isPlayingOfflineFile ? (
            <span className="badge badge-cached">Offline</span>
          ) : playback ? (
            <span
              className={`badge ${
                playback.mode === 'PRESIGNED_URL' ? 'badge-cached' : 'badge-soundcloud'
              }`}
            >
              {playback.mode === 'PRESIGNED_URL' ? 'R2' : 'Stream'}
            </span>
          ) : null}
          {isRemoteMode && activeConnectDevice && (
            <button
              type="button"
              className="now-playing-output-pill"
              onClick={() => void onReclaimToThisDevice()}
              title="Kliknij, aby przełączyć na ten komputer"
            >
              {activeConnectDevice.type === 'MOBILE' ? (
                <Smartphone size={13} />
              ) : activeConnectDevice.type === 'TV' ? (
                <Tv size={13} />
              ) : (
                <Laptop size={13} />
              )}{' '}
              {activeConnectDevice.name}
            </button>
          )}
        </div>
      </div>

      <div className="now-playing-grid">
        {/* Left/Main Stage: Large Artwork + Controls */}
        <section className="now-playing-stage">
          <div className="now-playing-art-wrap">
            <div className="now-playing-art-glow" />
            <div className="now-playing-art">
              {coverSrc ? (
                <img src={coverSrc} alt={currentTrack.title} />
              ) : (
                <Music size={72} />
              )}
            </div>
          </div>

          <div className="now-playing-meta-row">
            <div style={{ minWidth: 0, flex: 1 }}>
              <h1 className="now-playing-title">{currentTrack.title}</h1>
              <p className="now-playing-artist">
                {currentTrack.artistBrowseId && onOpenArtist ? (
                  <button
                    type="button"
                    className="link-inline"
                    style={{ fontSize: 15 }}
                    onClick={() => onOpenArtist(currentTrack.artistBrowseId!)}
                  >
                    {currentTrack.artist}
                  </button>
                ) : (
                  currentTrack.artist
                )}
                {currentTrack.album ? (
                  <>
                    {' · '}
                    {currentTrack.albumBrowseId && onOpenAlbum ? (
                      <button
                        type="button"
                        className="link-inline"
                        style={{ fontSize: 15 }}
                        onClick={() => onOpenAlbum(currentTrack.albumBrowseId!)}
                      >
                        {currentTrack.album}
                      </button>
                    ) : (
                      currentTrack.album
                    )}
                  </>
                ) : null}
              </p>
            </div>

            <div className="now-playing-quick-actions">
              {downloadTask &&
              (downloadTask.status === 'queued' || downloadTask.status === 'downloading') ? (
                <button
                  type="button"
                  className="download-progress-pill"
                  onClick={handleDownloadClick}
                >
                  <span>
                    {downloadTask.status === 'queued' ? 'Kolejka' : `${downloadTask.progress}%`}
                  </span>
                  <X size={12} />
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-btn"
                  style={isDownloaded ? { color: 'var(--success)' } : undefined}
                  disabled={isEffectiveOffline && !isDownloaded}
                  title={isDownloaded ? 'Pobrano offline (usuń)' : 'Pobierz offline'}
                  onClick={handleDownloadClick}
                >
                  {isDownloaded ? <CheckCircle2 size={20} /> : <Download size={20} />}
                </button>
              )}

              <button
                type="button"
                className={`icon-btn ${currentTrack.liked ? 'liked' : ''}`}
                disabled={isEffectiveOffline}
                title={currentTrack.liked ? 'Usuń z ulubionych' : 'Dodaj do ulubionych'}
                onClick={() => void onToggleLike(currentTrack)}
              >
                <Heart
                  size={22}
                  fill={currentTrack.liked ? '#FF6A3D' : 'none'}
                  stroke={currentTrack.liked ? '#FF6A3D' : 'currentColor'}
                />
              </button>
            </div>
          </div>

          {error && !isRemoteMode && (
            <div className="alert-error" style={{ width: '100%' }}>
              {error}
            </div>
          )}

          {/* Wide Seek Bar */}
          <div className="now-playing-progress">
            <div className="progress-track-wrap" style={{ height: 18 }}>
              <div className="progress-track-bg" style={{ height: 6 }}>
                <div className="progress-track-fill" style={{ width: `${progressPct}%` }} />
              </div>
              <input
                className="range-overlay"
                type="range"
                min={0}
                max={maxDuration}
                value={Math.min(positionMs, maxDuration)}
                disabled={!isRemoteMode && isLoadingTrack}
                onChange={(e) => handleSeek(Number(e.target.value))}
              />
            </div>
            <div className="now-playing-times">
              <span>{formatDurationMs(positionMs)}</span>
              <span>{formatDurationMs(durationMs)}</span>
            </div>
          </div>

          {/* Main Transport Controls */}
          <div className="now-playing-controls">
            <button
              type="button"
              className={`icon-btn ${shuffle ? 'active' : ''}`}
              title="Losowo"
              disabled={isRemoteMode}
              onClick={toggleShuffle}
            >
              <Shuffle size={19} />
            </button>

            <button
              type="button"
              className="icon-btn"
              style={{ color: '#F2F0EA' }}
              title="Poprzedni"
              onClick={handlePrev}
            >
              <SkipBack size={24} fill="currentColor" />
            </button>

            <button
              type="button"
              className="now-playing-play-btn"
              title={isPlaying ? 'Pauza' : 'Odtwórz'}
              disabled={!isRemoteMode && isLoadingTrack}
              onClick={handlePlayPause}
            >
              {!isRemoteMode && isLoadingTrack ? (
                <Loader2 size={24} />
              ) : isPlaying ? (
                <Pause size={24} fill="currentColor" />
              ) : (
                <Play size={24} fill="currentColor" style={{ marginLeft: 3 }} />
              )}
            </button>

            <button
              type="button"
              className="icon-btn"
              style={{ color: '#F2F0EA' }}
              title="Następny"
              onClick={handleNext}
            >
              <SkipForward size={24} fill="currentColor" />
            </button>

            <button
              type="button"
              className={`icon-btn ${repeatMode !== 'OFF' ? 'active' : ''}`}
              title={`Powtarzanie: ${repeatMode}`}
              disabled={isRemoteMode}
              onClick={cycleRepeatMode}
            >
              {repeatMode === 'ONE' ? <Repeat1 size={19} /> : <Repeat size={19} />}
            </button>
          </div>

          {/* Volume + Autoplay Row */}
          <div className="now-playing-footer-row">
            <div className="now-playing-vol">
              <button
                type="button"
                className="icon-btn"
                title="Wycisz"
                onClick={handleMuteToggle}
              >
                {volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
              </button>
              <div className="progress-track-wrap" style={{ width: 130 }}>
                <div className="progress-track-bg">
                  <div className="progress-track-fill volume" style={{ width: `${volumePct}%` }} />
                </div>
                <input
                  className="range-overlay"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                />
              </div>
              <span className="time-label">{volumePct}%</span>
            </div>

            {!isRemoteMode && (
              <button
                type="button"
                className={`autoplay-pill ${autoplayEnabled ? 'active' : ''}`}
                onClick={toggleAutoplay}
              >
                <Sparkles size={13} />
                <span>
                  {isFetchingAutoplay
                    ? 'AI dobiera…'
                    : autoplayEnabled
                      ? 'Autoplay AI: Wł.'
                      : 'Autoplay AI: Wył.'}
                </span>
              </button>
            )}
          </div>
        </section>

        {/* Right Column: Live Queue & Synchronized Lyrics Tabs */}
        <aside className="now-playing-queue">
          <div className="now-playing-tabs">
            <button
              type="button"
              className={`now-playing-tab ${rightTab === 'queue' ? 'active' : ''}`}
              onClick={() => setRightTab('queue')}
            >
              <ListMusic size={14} /> Kolejka ({upNext.length})
            </button>
            <button
              type="button"
              className={`now-playing-tab ${rightTab === 'lyrics' ? 'active' : ''}`}
              onClick={() => setRightTab('lyrics')}
            >
              <Mic2 size={14} /> Tekst
            </button>
          </div>

          {rightTab === 'lyrics' ? (
            <LyricsPanel
              trackId={currentTrack.id}
              positionMs={positionMs}
              onSeek={handleSeek}
            />
          ) : (
            <div className="now-playing-queue-list">
              {upNext.length === 0 ? (
                <div className="now-playing-queue-empty">
                  {autoplayEnabled && !isEffectiveOffline
                    ? 'Gdy utwór dobiegnie końca, Autoplay AI automatycznie dobierze kolejne pasujące piosenki.'
                    : 'Brak kolejnych utworów w kolejce.'}
                </div>
              ) : (
                upNext.map(({ track, idx }) => {
                  const itemCover = downloadedTracks[track.id]?.localCoverUri ?? track.coverUrl;
                  return (
                    <div key={`${track.id}-${idx}`} className="queue-item">
                      {itemCover ? (
                        <img className="queue-cover-sm" src={itemCover} alt={track.title} />
                      ) : (
                        <div className="queue-cover-sm">
                          <Music size={14} />
                        </div>
                      )}
                      <button
                        type="button"
                        className="queue-item-main"
                        onClick={() => handleSelectQueueItem(track, idx)}
                      >
                        <div className="track-title" style={{ fontSize: 13 }}>
                          {track.title}
                        </div>
                        <div className="track-artist" style={{ fontSize: 12 }}>
                          {track.artist}
                        </div>
                      </button>
                      <span className="time-label">{formatDurationMs(track.durationMs)}</span>
                      {!isRemoteMode && (
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 24, height: 24 }}
                          title="Usuń z kolejki"
                          onClick={() => removeFromQueue(idx)}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
