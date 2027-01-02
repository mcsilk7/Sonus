import { useEffect, useRef, useState } from 'react';
import {
  formatDurationMs,
  formatProviderLabel,
  type LyricsResponse,
  type SyncedLyricLine,
} from '@sonus/shared';
import {
  ArrowLeft,
  Loader2,
  LogOut,
  Music,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
} from 'lucide-react';
import { requestImmediateAudioSeek } from '../lib/audioBridge';
import { tvApiClient, useTvPlayerStore } from '../lib/sonus';
import { focusPreferredOrFirst } from '../lib/spatialNav';

interface NowPlayingScreenProps {
  connectStatus: string;
  deviceName: string;
  autoplayBlocked: boolean;
  onUnlockAudio: () => void;
  onSeekPublish: (posMs: number) => void;
  onBack: () => void;
  onLogout: () => void;
}

function findActiveLyricIndex(lines: SyncedLyricLine[], positionMs: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].startTimeMs <= positionMs + 150) {
      idx = i;
    } else {
      break;
    }
  }
  return idx;
}

export function NowPlayingScreen({
  connectStatus,
  deviceName,
  autoplayBlocked,
  onUnlockAudio,
  onSeekPublish,
  onBack,
  onLogout,
}: NowPlayingScreenProps) {
  const currentTrack = useTvPlayerStore((s) => s.currentTrack);
  const queue = useTvPlayerStore((s) => s.queue);
  const currentIndex = useTvPlayerStore((s) => s.currentIndex);
  const isPlaying = useTvPlayerStore((s) => s.isPlaying);
  const isLoadingTrack = useTvPlayerStore((s) => s.isLoadingTrack);
  const positionMs = useTvPlayerStore((s) => s.positionMs);
  const durationMs = useTvPlayerStore((s) => s.durationMs);
  const volume = useTvPlayerStore((s) => s.volume);
  const error = useTvPlayerStore((s) => s.error);

  const togglePlayPause = useTvPlayerStore((s) => s.togglePlayPause);
  const nextTrack = useTvPlayerStore((s) => s.nextTrack);
  const previousTrack = useTvPlayerStore((s) => s.previousTrack);
  const setVolume = useTvPlayerStore((s) => s.setVolume);

  const [lyrics, setLyrics] = useState<LyricsResponse | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const activeLineRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => focusPreferredOrFirst(), 120);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!currentTrack?.id) {
      setLyrics(null);
      return;
    }
    let active = true;
    setLoadingLyrics(true);
    setLyrics(null);
    void tvApiClient
      .getTrackLyrics(currentTrack.id)
      .then((res) => {
        if (active) setLyrics(res);
      })
      .catch(() => {
        if (active) setLyrics(null);
      })
      .finally(() => {
        if (active) setLoadingLyrics(false);
      });
    return () => {
      active = false;
    };
  }, [currentTrack?.id]);

  const syncedLines = lyrics?.syncedLyrics ?? [];
  const activeIdx =
    lyrics?.hasTimestamps && syncedLines.length > 0
      ? findActiveLyricIndex(syncedLines, positionMs)
      : -1;

  useEffect(() => {
    if (activeIdx >= 0 && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIdx]);

  const maxDur = Math.max(durationMs, currentTrack?.durationMs ?? 0, 1);
  const pct = Math.min(100, Math.max(0, (positionMs / maxDur) * 100));
  const upNext = queue.slice(Math.max(0, currentIndex + 1), Math.max(0, currentIndex + 1) + 7);

  const handleSeekDelta = (deltaMs: number) => {
    const nextPos = Math.max(0, Math.min(maxDur, positionMs + deltaMs));
    requestImmediateAudioSeek(nextPos);
    onSeekPublish(nextPos);
  };

  const handleAdjustVolume = (delta: number) => {
    const next = Math.max(0, Math.min(1, Math.round((volume + delta) * 10) / 10));
    setVolume(next);
  };

  return (
    <div className="np-root">
      {currentTrack?.coverUrl && (
        <div
          className="np-backdrop"
          style={{ backgroundImage: `url("${currentTrack.coverUrl}")` }}
        />
      )}
      <div className="np-scrim" />

      <div className="np-layer np-topbar">
        <button type="button" className="np-pill-btn" data-tv-focusable="true" onClick={onBack}>
          <ArrowLeft size={18} /> Biblioteka
        </button>

        <div className="np-status">
          <span
            className="live-dot"
            style={{
              background: connectStatus === 'connected' ? 'var(--online)' : 'var(--text-muted)',
            }}
          />
          <span>
            {deviceName}
            {currentTrack ? ` · ${formatProviderLabel(currentTrack.sourceProvider)}` : ''}
          </span>
        </div>

        <button
          type="button"
          className="np-pill-btn"
          style={{ color: 'var(--danger)' }}
          data-tv-focusable="true"
          onClick={onLogout}
        >
          <LogOut size={16} /> Wyloguj
        </button>
      </div>

      {autoplayBlocked && (
        <div className="np-layer unlock-banner" style={{ marginTop: 12 }}>
          <span>Przeglądarka TV wymaga jednego kliknięcia OK, aby odblokować dźwięk.</span>
          <button
            type="button"
            className="tv-btn tv-btn-primary"
            data-tv-focusable="true"
            data-tv-preferred="true"
            onClick={onUnlockAudio}
          >
            Odblokuj dźwięk
          </button>
        </div>
      )}

      <div className="np-layer np-center">
        <div>
          <div className="np-cover-box">
            {currentTrack?.coverUrl ? (
              <img src={currentTrack.coverUrl} alt={currentTrack.title} />
            ) : (
              <Music size={86} />
            )}
          </div>
          <div className="np-title">
            {currentTrack ? currentTrack.title : 'Oczekiwanie na utwór…'}
          </div>
          <div className="np-artist">
            {currentTrack
              ? currentTrack.artist
              : 'Przełącz odtwarzanie z telefonu lub komputera przez Sonus Connect'}
          </div>
          {error && <div style={{ color: 'var(--danger)', marginTop: 8, fontSize: 15 }}>{error}</div>}
        </div>

        <div className="np-lyrics-box">
          <div className="np-lyrics-kicker">
            {lyrics?.found ? 'TEKST PIOSENKI' : 'NASTĘPNE W KOLEJCE'}
          </div>

          {loadingLyrics ? (
            <div className="tv-boot" style={{ fontSize: 16 }}>
              Wczytywanie tekstu…
            </div>
          ) : lyrics?.hasTimestamps && syncedLines.length > 0 ? (
            <div className="np-lyrics-scroll">
              {syncedLines.map((line, i) => {
                const isActive = i === activeIdx;
                const isPast = activeIdx >= 0 && i < activeIdx;
                return (
                  <div
                    key={`${line.startTimeMs}-${i}`}
                    ref={isActive ? activeLineRef : undefined}
                    className={`np-lyric-line ${isActive ? 'active' : isPast ? 'past' : ''}`}
                  >
                    {line.text || '♪'}
                  </div>
                );
              })}
            </div>
          ) : lyrics?.plainLyrics ? (
            <div className="np-lyrics-scroll">
              <div style={{ whiteSpace: 'pre-wrap', fontSize: 21, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
                {lyrics.plainLyrics}
              </div>
            </div>
          ) : upNext.length > 0 ? (
            <div className="np-lyrics-scroll" style={{ gap: 10 }}>
              {upNext.map((t, idx) => (
                <div
                  key={`${t.id}-${idx}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    padding: '10px 0',
                    borderBottom: '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  <span style={{ width: 26, color: 'var(--text-muted)', fontWeight: 700 }}>
                    {idx + 1}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="tv-card-title">{t.title}</div>
                    <div className="tv-card-sub">{t.artist}</div>
                  </div>
                  <span style={{ color: 'var(--text-muted)', fontSize: 14 }}>
                    {formatDurationMs(t.durationMs)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="tv-boot" style={{ fontSize: 18 }}>
              Brak tekstu dla tego utworu
            </div>
          )}
        </div>
      </div>

      <div className="np-layer np-controls">
        <div className="np-progress-row">
          <span className="np-time">{formatDurationMs(positionMs)}</span>
          <div className="np-bar-bg">
            <div className="np-bar-fill" style={{ width: `${pct}%` }} />
          </div>
          <span className="np-time">{formatDurationMs(maxDur)}</span>
        </div>

        <div className="np-transport">
          <div className="np-group">
            <button
              type="button"
              className="np-ctrl-btn"
              data-tv-focusable="true"
              onClick={() => handleSeekDelta(-15_000)}
            >
              -15s
            </button>

            <button
              type="button"
              className="np-ctrl-btn"
              data-tv-focusable="true"
              onClick={() => void previousTrack()}
            >
              <SkipBack size={22} fill="currentColor" />
            </button>

            <button
              type="button"
              className="np-play-btn"
              data-tv-focusable="true"
              data-tv-preferred={!autoplayBlocked ? 'true' : undefined}
              onClick={() => {
                if (autoplayBlocked) {
                  onUnlockAudio();
                } else {
                  togglePlayPause();
                }
              }}
            >
              {isLoadingTrack ? (
                <Loader2 size={26} />
              ) : isPlaying ? (
                <Pause size={28} fill="currentColor" />
              ) : (
                <Play size={28} fill="currentColor" style={{ marginLeft: 3 }} />
              )}
            </button>

            <button
              type="button"
              className="np-ctrl-btn"
              data-tv-focusable="true"
              onClick={() => void nextTrack(true)}
            >
              <SkipForward size={22} fill="currentColor" />
            </button>

            <button
              type="button"
              className="np-ctrl-btn"
              data-tv-focusable="true"
              onClick={() => handleSeekDelta(15_000)}
            >
              +15s
            </button>
          </div>

          <div className="np-group">
            <button
              type="button"
              className="np-ctrl-btn"
              data-tv-focusable="true"
              onClick={() => handleAdjustVolume(-0.1)}
            >
              <Volume1 size={20} /> −
            </button>
            <span style={{ width: 52, textAlign: 'center', fontWeight: 700, fontSize: 17 }}>
              {Math.round(volume * 100)}%
            </span>
            <button
              type="button"
              className="np-ctrl-btn"
              data-tv-focusable="true"
              onClick={() => handleAdjustVolume(0.1)}
            >
              <Volume2 size={20} /> +
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
