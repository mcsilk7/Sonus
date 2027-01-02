import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthResponse } from '@sonus/shared';
import { useTvConnect } from './hooks/useTvConnect';
import {
  consumePendingSeekAfterLoad,
  registerAudioSeekHandler,
  requestImmediateAudioSeek,
} from './lib/audioBridge';
import {
  tvAuthStore,
  tvPlayerStore,
  useTvAuthStore,
  useTvPlayerStore,
} from './lib/sonus';
import { installTvKeyNavigation, type RemoteMediaAction } from './lib/spatialNav';
import { setTvWakeLock } from './lib/wakeLock';
import { ActivateScreen } from './screens/ActivateScreen';
import { HomeLibraryScreen } from './screens/HomeLibraryScreen';
import { NowPlayingScreen } from './screens/NowPlayingScreen';
import { PairingScreen } from './screens/PairingScreen';

type TvRoute = 'home' | 'nowPlaying';

function isActivatePage(): { active: boolean; code: string } {
  const path = window.location.pathname.replace(/\/+$/, '');
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code') ?? '';
  return {
    active: path.endsWith('/activate'),
    code,
  };
}

export function App() {
  const activateInfo = isActivatePage();

  const user = useTvAuthStore((s) => s.user);
  const isAuthenticated = useTvAuthStore((s) => s.isAuthenticated);
  const isBootstrapping = useTvAuthStore((s) => s.isBootstrapping);
  const bootstrap = useTvAuthStore((s) => s.bootstrap);
  const logout = useTvAuthStore((s) => s.logout);

  const resolvedAudioUrl = useTvPlayerStore((s) => s.resolvedAudioUrl);
  const isPlaying = useTvPlayerStore((s) => s.isPlaying);
  const volume = useTvPlayerStore((s) => s.volume);
  const isMuted = useTvPlayerStore((s) => s.isMuted);
  const repeatMode = useTvPlayerStore((s) => s.repeatMode);
  const setIsPlaying = useTvPlayerStore((s) => s.setIsPlaying);
  const setProgress = useTvPlayerStore((s) => s.setProgress);
  const handleTrackEnded = useTvPlayerStore((s) => s.handleTrackEnded);
  const resetPlayer = useTvPlayerStore((s) => s.reset);

  const [route, setRoute] = useState<TvRoute>('home');
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedSrcRef = useRef<string | null>(null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const navigateToNowPlaying = useCallback(() => {
    setRoute('nowPlaying');
  }, []);

  const connect = useTvConnect(
    !activateInfo.active && isAuthenticated,
    user?.id ?? null,
    user?.username,
    navigateToNowPlaying
  );

  // Screen Wake Lock during active TV playback
  useEffect(() => {
    setTvWakeLock(isPlaying);
    return () => setTvWakeLock(false);
  }, [isPlaying]);

  // Register seek bridge to HTML5 <audio>
  useEffect(() => {
    registerAudioSeekHandler((ms) => {
      const el = audioRef.current;
      if (el && Number.isFinite(ms)) {
        el.currentTime = Math.max(0, ms) / 1000;
        setProgress(ms);
      }
    });
    return () => registerAudioSeekHandler(null);
  }, [setProgress]);

  // Cohesive <audio> playback manager
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!resolvedAudioUrl) {
      loadedSrcRef.current = null;
      audio.pause();
      audio.removeAttribute('src');
      return;
    }

    if (loadedSrcRef.current !== resolvedAudioUrl) {
      loadedSrcRef.current = resolvedAudioUrl;
      audio.src = resolvedAudioUrl;
      audio.load();
    }

    if (isPlaying) {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        void playPromise
          .then(() => setAutoplayBlocked(false))
          .catch((err: unknown) => {
            const name = err instanceof Error ? err.name : '';
            if (name === 'NotAllowedError') {
              setAutoplayBlocked(true);
            } else if (name !== 'AbortError') {
              setIsPlaying(false);
            }
          });
      }
    } else {
      audio.pause();
    }
  }, [resolvedAudioUrl, isPlaying, setIsPlaying]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = isMuted;
  }, [volume, isMuted]);

  // Global D-pad + Samsung Tizen remote media keys
  useEffect(() => {
    if (activateInfo.active) return;

    const handleMediaAction = (action: RemoteMediaAction) => {
      const store = tvPlayerStore.getState();
      switch (action) {
        case 'BACK':
          setRoute((curr) => (curr === 'nowPlaying' ? 'home' : curr));
          break;
        case 'PLAY':
          store.setIsPlaying(true);
          break;
        case 'PAUSE':
          store.setIsPlaying(false);
          break;
        case 'PLAY_PAUSE':
          store.togglePlayPause();
          break;
        case 'NEXT':
          void store.nextTrack(true);
          break;
        case 'PREV':
          void store.previousTrack();
          break;
        case 'FAST_FORWARD':
          requestImmediateAudioSeek(store.positionMs + 15_000);
          connect.publishTvSeek(store.positionMs + 15_000);
          break;
        case 'REWIND':
          requestImmediateAudioSeek(Math.max(0, store.positionMs - 15_000));
          connect.publishTvSeek(Math.max(0, store.positionMs - 15_000));
          break;
        default:
          break;
      }
    };

    return installTvKeyNavigation(handleMediaAction);
  }, [activateInfo.active, connect]);

  const handleUnlockAudio = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    void audio
      .play()
      .then(() => {
        setAutoplayBlocked(false);
        setIsPlaying(true);
      })
      .catch(() => {});
  }, [setIsPlaying]);

  const handlePaired = useCallback((auth: AuthResponse) => {
    tvAuthStore.setState({
      user: auth.user,
      isAuthenticated: true,
      isBootstrapping: false,
      error: null,
    });
    setRoute('home');
  }, []);

  const handleLogout = useCallback(() => {
    resetPlayer();
    void logout();
    setRoute('home');
  }, [logout, resetPlayer]);

  if (activateInfo.active) {
    return isBootstrapping ? (
      <div className="tv-boot">Ładowanie…</div>
    ) : (
      <ActivateScreen initialCode={activateInfo.code} />
    );
  }

  return (
    <>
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
        onEnded={() => {
          void (async () => {
            const el = audioRef.current;
            await handleTrackEnded();
            if (repeatMode === 'ONE' && el) {
              el.currentTime = 0;
              void el.play().catch(() => setIsPlaying(false));
            }
          })();
        }}
        onError={(e) => {
          const el = e.currentTarget;
          if (!el.getAttribute('src') || !resolvedAudioUrl) return;
          const msg = el.error?.message || `Kod błędu audio: ${el.error?.code ?? 'nieznany'}`;
          tvPlayerStore.setState({ isPlaying: false, error: `Błąd audio (${msg})` });
        }}
      />

      {isBootstrapping ? (
        <div className="tv-boot">Uruchamianie Sonus TV…</div>
      ) : !isAuthenticated || !user ? (
        <PairingScreen onAuthenticated={handlePaired} />
      ) : route === 'nowPlaying' ? (
        <NowPlayingScreen
          connectStatus={connect.connectionStatus}
          deviceName={connect.myDeviceName}
          autoplayBlocked={autoplayBlocked}
          onUnlockAudio={handleUnlockAudio}
          onSeekPublish={connect.publishTvSeek}
          onBack={() => setRoute('home')}
          onLogout={handleLogout}
        />
      ) : (
        <HomeLibraryScreen
          user={user}
          connectStatus={connect.connectionStatus}
          deviceName={connect.myDeviceName}
          onPlayQueue={connect.playQueueLocallyOnTv}
          onOpenNowPlaying={navigateToNowPlaying}
          onLogout={handleLogout}
        />
      )}
    </>
  );
}
