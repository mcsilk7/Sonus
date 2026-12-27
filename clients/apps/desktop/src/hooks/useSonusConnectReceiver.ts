import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CastMediaPayload,
  ConnectCommandAction,
  ConnectReceiverStatus,
  DiscoveredDevice,
  PendingPairRequest,
  RemotePlaybackState,
  Track,
} from '@sonus/shared';
import {
  requestImmediateAudioSeek,
  scheduleSeekAfterTrackLoad,
} from '../lib/audioBridge';
import { apiClient, playerStore, usePlayerStore } from '../lib/sonus';
import type { DesktopIncomingCommand } from '../vite-env';

function buildSnapshot(status: ConnectReceiverStatus | null): RemotePlaybackState {
  const s = playerStore.getState();
  const nearbyTvs = (status?.nearbyDevices ?? []).filter(
    (d) => d.kind === 'chromecast' || d.kind === 'dlna'
  );
  return {
    isPlaying: s.isPlaying,
    currentTrack: s.currentTrack,
    positionMs: Math.round(s.positionMs),
    durationMs: Math.round(s.durationMs || s.currentTrack?.durationMs || 0),
    volume: s.isMuted ? 0 : s.volume,
    queue: s.queue,
    currentIndex: s.currentIndex,
    repeatMode: s.repeatMode,
    shuffle: s.shuffle,
    autoplayEnabled: s.autoplayEnabled,
    nearbyTvs,
    activeCastDevice: status?.activeCastDevice ?? null,
    updatedAt: Date.now(),
  };
}

function waitForResolvedAudioUrl(timeoutMs = 5000): Promise<string | null> {
  const current = playerStore.getState();
  if (current.resolvedAudioUrl) {
    return Promise.resolve(current.resolvedAudioUrl);
  }
  if (!current.isLoadingTrack) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = (url: string | null) => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        unsub();
        resolve(url);
      }
    };
    const timer = window.setTimeout(() => finish(playerStore.getState().resolvedAudioUrl), timeoutMs);
    const unsub = playerStore.subscribe((state) => {
      if (state.resolvedAudioUrl) {
        finish(state.resolvedAudioUrl);
      } else if (!state.isLoadingTrack) {
        finish(null);
      }
    });
  });
}

export interface SonusConnectReceiverController {
  isAvailable: boolean;
  status: ConnectReceiverStatus | null;
  pendingRequest: PendingPairRequest | null;
  activeCastDevice: DiscoveredDevice | null;
  isPlayingOnPhone: boolean;
  phonePlaybackState: RemotePlaybackState | null;
  setDiscoverable: (enabled: boolean) => Promise<void>;
  respondToPairRequest: (requestId: string, allow: boolean) => Promise<void>;
  disconnectController: () => Promise<void>;
  refreshDevices: () => Promise<void>;
  castToDevice: (device: DiscoveredDevice) => Promise<void>;
  castPause: () => Promise<void>;
  castResume: () => Promise<void>;
  castSeek: (positionMs: number) => Promise<void>;
  castSetVolume: (volume: number) => Promise<void>;
  stopCasting: () => Promise<void>;
  handoffToPhone: () => Promise<void>;
  reclaimFromPhone: () => Promise<void>;
  sendPhoneCommand: (
    action: ConnectCommandAction,
    payload?: Record<string, unknown>
  ) => Promise<void>;
}

export function useSonusConnectReceiver(
  isAuthenticated: boolean,
  userId: string | null,
  onNotify: (message: string) => void
): SonusConnectReceiverController {
  const bridge = typeof window !== 'undefined' ? window.sonusDesktop?.connect : undefined;
  const isAvailable = Boolean(bridge);

  const [status, setStatus] = useState<ConnectReceiverStatus | null>(null);
  const [pendingRequest, setPendingRequest] = useState<PendingPairRequest | null>(null);
  const [isPlayingOnPhone, setIsPlayingOnPhone] = useState(false);
  const [phonePlaybackState, setPhonePlaybackState] = useState<RemotePlaybackState | null>(null);
  const statusRef = useRef<ConnectReceiverStatus | null>(null);
  statusRef.current = status;
  const phoneStateRef = useRef<RemotePlaybackState | null>(null);
  phoneStateRef.current = phonePlaybackState;
  const isPlayingOnPhoneRef = useRef<boolean>(false);
  isPlayingOnPhoneRef.current = isPlayingOnPhone;

  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const currentTrackId = usePlayerStore((s) => s.currentTrack?.id ?? null);
  const durationMs = usePlayerStore((s) => s.durationMs);
  const volume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const queueLength = usePlayerStore((s) => s.queue.length);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const autoplayEnabled = usePlayerStore((s) => s.autoplayEnabled);

  const pushState = useCallback(
    (overrideStatus?: ConnectReceiverStatus | null) => {
      if (!bridge) {
        return;
      }
      bridge.sendStateUpdate(
        buildSnapshot(overrideStatus !== undefined ? overrideStatus : statusRef.current)
      );
    },
    [bridge]
  );

  const castToDevice = useCallback(
    async (device: DiscoveredDevice) => {
      if (!bridge) {
        return;
      }

      let handoffPositionMs: number | null = null;

      // If music is currently playing on the Phone, pause the Phone first and pull its track/queue
      // so Phone immediately switches to remote mode and only the TV plays!
      if (isPlayingOnPhoneRef.current) {
        const remote = phoneStateRef.current;
        isPlayingOnPhoneRef.current = false;
        setIsPlayingOnPhone(false);
        await bridge.reclaimFromPhone();

        if (remote?.currentTrack) {
          const targetTrack = remote.currentTrack;
          const targetQueue = remote.queue.length > 0 ? remote.queue : [targetTrack];
          const foundIdx = targetQueue.findIndex((t) => t.id === targetTrack.id);
          const startIdx = foundIdx >= 0 ? foundIdx : 0;
          handoffPositionMs = Math.max(0, Math.round(remote.positionMs || 0));

          scheduleSeekAfterTrackLoad(handoffPositionMs);
          await playerStore.getState().playQueue(targetQueue, startIdx);
        }
      }

      let s = playerStore.getState();
      if (!s.resolvedAudioUrl && s.isLoadingTrack) {
        await waitForResolvedAudioUrl(5000);
        s = playerStore.getState();
      }
      if (!s.currentTrack || !s.resolvedAudioUrl) {
        onNotify('Najpierw wybierz utwór do odtworzenia, aby wysłać dźwięk na telewizor.');
        return;
      }

      const media: CastMediaPayload = {
        url: s.resolvedAudioUrl,
        title: s.currentTrack.title,
        artist: s.currentTrack.artist,
        album: s.currentTrack.album,
        coverUrl: s.currentTrack.coverUrl,
        mimeType: s.playback?.mimeType ?? null,
        durationMs: Math.round(s.durationMs || s.currentTrack.durationMs || 0),
        positionMs: handoffPositionMs ?? Math.round(s.positionMs),
      };

      try {
        const updated = await bridge.castPlay(device.id, media);
        if (updated) {
          statusRef.current = updated;
          setStatus(updated);
          pushState(updated);
        }
        onNotify(`Wysyłanie dźwięku na „${device.name}”`);
      } catch (err) {
        onNotify(
          err instanceof Error
            ? `Nie udało się wysłać dźwięku na TV: ${err.message}`
            : 'Nie udało się połączyć z telewizorem'
        );
      }
    },
    [bridge, onNotify, pushState]
  );

  const stopCasting = useCallback(async () => {
    if (!bridge) {
      return;
    }
    const prevName = statusRef.current?.activeCastDevice?.name;
    const updated = await bridge.castStop();
    if (updated) {
      statusRef.current = updated;
      setStatus(updated);
      pushState(updated);
    }
    if (prevName) {
      onNotify(`Powrócono z „${prevName}” na ten komputer`);
    }
  }, [bridge, onNotify, pushState]);

  const refreshDevices = useCallback(async () => {
    if (!bridge) {
      return;
    }
    const updated = await bridge.refreshDevices();
    if (updated) {
      statusRef.current = updated;
      setStatus(updated);
      pushState(updated);
    }
  }, [bridge, pushState]);

  const executeCommand = useCallback(
    async (command: DesktopIncomingCommand) => {
      const store = playerStore.getState();

      switch (command.action) {
        case 'PLAY_TRACK': {
          setIsPlayingOnPhone(false);
          const payload = command.payload ?? {};
          const sonusId =
            typeof payload.sonusId === 'string'
              ? payload.sonusId
              : typeof payload.sonus_id === 'string'
                ? payload.sonus_id
                : null;
          if (!sonusId) {
            return;
          }
          const positionMs =
            typeof payload.positionMs === 'number' && Number.isFinite(payload.positionMs)
              ? payload.positionMs
              : 0;

          let targetTrack: Track | null =
            (payload.track as Track | undefined) ??
            store.queue.find((t) => t.id === sonusId) ??
            null;

          if (!targetTrack) {
            try {
              targetTrack = await apiClient.getTrack(sonusId);
            } catch (err) {
              onNotify(
                err instanceof Error
                  ? `Sonus Connect: ${err.message}`
                  : 'Sonus Connect: nie udało się pobrać utworu'
              );
              return;
            }
          }

          if (store.currentTrack?.id === targetTrack.id && store.resolvedAudioUrl) {
            if (positionMs > 0) {
              requestImmediateAudioSeek(positionMs);
            }
            store.setIsPlaying(true);
            return;
          }

          scheduleSeekAfterTrackLoad(positionMs);
          await store.playTrack(targetTrack);
          break;
        }

        case 'PAUSE': {
          store.setIsPlaying(false);
          break;
        }

        case 'RESUME': {
          setIsPlayingOnPhone(false);
          if (store.currentTrack) {
            store.setIsPlaying(true);
          }
          break;
        }

        case 'SEEK': {
          const pos = command.payload?.positionMs;
          if (typeof pos === 'number' && Number.isFinite(pos)) {
            requestImmediateAudioSeek(pos);
          }
          break;
        }

        case 'NEXT': {
          await store.nextTrack(true);
          break;
        }

        case 'PREV': {
          await store.previousTrack();
          break;
        }

        case 'SET_VOLUME': {
          const vol = command.payload?.volume;
          if (typeof vol === 'number' && Number.isFinite(vol)) {
            store.setVolume(vol);
          }
          break;
        }

        case 'SYNC_QUEUE': {
          const payload = command.payload ?? {};
          const incomingQueue = Array.isArray(payload.queue) ? (payload.queue as Track[]) : [];
          if (incomingQueue.length === 0) {
            return;
          }
          const idx =
            typeof payload.currentIndex === 'number' && Number.isFinite(payload.currentIndex)
              ? Math.min(Math.max(0, Math.floor(payload.currentIndex)), incomingQueue.length - 1)
              : 0;
          const autoPlay = payload.autoPlay !== false;
          const pos =
            typeof payload.positionMs === 'number' && Number.isFinite(payload.positionMs)
              ? payload.positionMs
              : undefined;

          if (autoPlay) {
            setIsPlayingOnPhone(false);
            scheduleSeekAfterTrackLoad(pos);
            await store.playQueue(incomingQueue, idx);
          } else {
            playerStore.setState({ queue: [...incomingQueue] });
          }
          break;
        }

        case 'CAST_TO_TV': {
          const deviceId =
            typeof command.payload?.deviceId === 'string'
              ? command.payload.deviceId.trim()
              : '';
          if (!deviceId) {
            return;
          }
          const latestStatus = statusRef.current ?? (bridge ? await bridge.getStatus() : null);
          const target = (latestStatus?.nearbyDevices ?? []).find((d) => d.id === deviceId);
          if (target) {
            await castToDevice(target);
          } else {
            onNotify('Wybrany telewizor nie jest już dostępny w sieci Wi-Fi.');
          }
          break;
        }

        case 'STOP_CAST': {
          await stopCasting();
          break;
        }

        case 'REFRESH_DEVICES': {
          await refreshDevices();
          break;
        }

        default:
          break;
      }

      pushState();
    },
    [bridge, castToDevice, onNotify, pushState, refreshDevices, stopCasting]
  );

  // Sync authenticated account ID with Main Process so same-account devices auto-connect
  useEffect(() => {
    if (!bridge) {
      return;
    }
    void bridge.setAccount(isAuthenticated ? userId : null);
  }, [bridge, isAuthenticated, userId]);

  // Subscribe to Main Process IPC events
  useEffect(() => {
    if (!bridge) {
      return;
    }

    let mounted = true;
    void bridge.getStatus().then((initial) => {
      if (mounted && initial) {
        statusRef.current = initial;
        setStatus(initial);
        setPendingRequest(initial.pendingRequest);
        pushState(initial);
      }
    });

    const unsubStatus = bridge.onStatusChanged((nextStatus) => {
      statusRef.current = nextStatus;
      setStatus(nextStatus);
      setPendingRequest(nextStatus.pendingRequest);
      if (!nextStatus.connectedController) {
        setIsPlayingOnPhone(false);
        setPhonePlaybackState(null);
      }
      pushState(nextStatus);
    });

    const unsubControllerState = bridge.onControllerStateUpdate((payload) => {
      setPhonePlaybackState(payload.state);
      isPlayingOnPhoneRef.current = payload.activeOnController;
      setIsPlayingOnPhone(payload.activeOnController);
      if (payload.activeOnController) {
        const localStore = playerStore.getState();
        if (localStore.isPlaying) {
          localStore.setIsPlaying(false);
        }
        if (statusRef.current?.activeCastDevice) {
          void bridge.castStop().then((updated) => {
            if (updated) {
              statusRef.current = updated;
              setStatus(updated);
              pushState(updated);
            }
          });
        }
      }
    });

    const unsubPair = bridge.onPairRequest((request) => {
      setPendingRequest(request);
    });

    const unsubCommand = bridge.onCommand((command) => {
      if (!isAuthenticated) {
        onNotify('Zaloguj się w aplikacji Sonus Desktop, aby przyjmować zdalne komendy.');
        return;
      }
      void executeCommand(command);
    });

    return () => {
      mounted = false;
      unsubStatus();
      unsubControllerState();
      unsubPair();
      unsubCommand();
    };
  }, [bridge, executeCommand, isAuthenticated, onNotify, pushState]);

  // Push STATE_UPDATE immediately when core playback state changes
  useEffect(() => {
    pushState();
  }, [
    pushState,
    isPlaying,
    currentTrackId,
    durationMs,
    volume,
    isMuted,
    queueLength,
    currentIndex,
    repeatMode,
    shuffle,
    autoplayEnabled,
  ]);

  // Push STATE_UPDATE every 1s while playing so remote controller progress stays responsive
  useEffect(() => {
    if (!bridge || !isPlaying) {
      return;
    }
    const timer = window.setInterval(() => {
      pushState();
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [bridge, isPlaying, pushState]);

  const setDiscoverable = useCallback(
    async (enabled: boolean) => {
      if (!bridge) {
        return;
      }
      const updated = await bridge.setDiscoverable(enabled);
      if (updated) {
        setStatus(updated);
      }
      onNotify(
        enabled
          ? 'Wykrywanie Sonus Connect (Wi-Fi) włączone'
          : 'Wykrywanie Sonus Connect (Wi-Fi) wyłączone'
      );
    },
    [bridge, onNotify]
  );

  const respondToPairRequest = useCallback(
    async (requestId: string, allow: boolean) => {
      if (!bridge) {
        return;
      }
      const reqName = pendingRequest?.deviceName ?? 'Urządzenie';
      pushState();
      const updated = await bridge.respondToPairRequest(requestId, allow);
      if (updated) {
        setStatus(updated);
        setPendingRequest(updated.pendingRequest);
      } else {
        setPendingRequest(null);
      }
      onNotify(
        allow
          ? `Połączono z urządzeniem „${reqName}”`
          : `Odrzucono połączenie z urządzeniem „${reqName}”`
      );
    },
    [bridge, onNotify, pendingRequest?.deviceName, pushState]
  );

  const disconnectController = useCallback(async () => {
    if (!bridge) {
      return;
    }
    const updated = await bridge.disconnectController();
    if (updated) {
      setStatus(updated);
    }
    onNotify('Rozłączono zdalny kontroler Sonus Connect');
  }, [bridge, onNotify]);

  const castPause = useCallback(async () => {
    if (bridge) {
      await bridge.castPause();
    }
  }, [bridge]);

  const castResume = useCallback(async () => {
    if (bridge) {
      await bridge.castResume();
    }
  }, [bridge]);

  const castSeek = useCallback(
    async (positionMs: number) => {
      if (bridge) {
        await bridge.castSeek(positionMs);
      }
    },
    [bridge]
  );

  const castSetVolume = useCallback(
    async (nextVol: number) => {
      if (bridge) {
        await bridge.castSetVolume(nextVol);
      }
    },
    [bridge]
  );

  const handoffToPhone = useCallback(async () => {
    if (!bridge) {
      return;
    }
    const controller = statusRef.current?.connectedController;
    if (!controller) {
      onNotify('Brak połączonego telefonu w tej sieci Wi-Fi.');
      return;
    }

    if (statusRef.current?.activeCastDevice) {
      const updated = await bridge.castStop();
      if (updated) {
        statusRef.current = updated;
        setStatus(updated);
      }
    }

    const s = playerStore.getState();
    const activeTrack = s.currentTrack;
    const activeQueue =
      s.queue.length > 0 ? s.queue : activeTrack ? [activeTrack] : [];
    const activeIndex =
      activeTrack && activeQueue.length > 0
        ? Math.max(
            0,
            s.currentIndex >= 0
              ? s.currentIndex
              : activeQueue.findIndex((t) => t.id === activeTrack.id)
          )
        : 0;
    const wasPlaying = s.isPlaying;
    const posMs = Math.max(0, Math.round(s.positionMs));

    // Pause desktop audio immediately so only the phone plays
    if (s.isPlaying) {
      s.setIsPlaying(false);
    }

    const ok = await bridge.handoffToPhone({
      track: activeTrack,
      queue: activeQueue,
      currentIndex: activeIndex,
      positionMs: posMs,
      autoPlay: wasPlaying,
    });

    if (ok) {
      setIsPlayingOnPhone(true);
      setPhonePlaybackState({
        isPlaying: wasPlaying,
        currentTrack: activeTrack,
        positionMs: posMs,
        durationMs: Math.round(s.durationMs || activeTrack?.durationMs || 0),
        volume: s.isMuted ? 0 : s.volume,
        queue: activeQueue,
        currentIndex: activeIndex,
        repeatMode: s.repeatMode,
        shuffle: s.shuffle,
        autoplayEnabled: s.autoplayEnabled,
        updatedAt: Date.now(),
      });
      onNotify(`Przełączono odtwarzanie na „${controller.deviceName}”`);
    } else {
      onNotify('Nie udało się przełączyć odtwarzania na telefon.');
    }
  }, [bridge, onNotify]);

  const reclaimFromPhone = useCallback(async () => {
    if (!bridge) {
      return;
    }
    const remote = phoneStateRef.current;
    await bridge.reclaimFromPhone();
    setIsPlayingOnPhone(false);

    if (remote?.currentTrack) {
      const targetTrack = remote.currentTrack;
      const targetQueue = remote.queue.length > 0 ? remote.queue : [targetTrack];
      const foundIdx = targetQueue.findIndex((t) => t.id === targetTrack.id);
      const startIdx = foundIdx >= 0 ? foundIdx : 0;
      const posMs = Math.max(0, Math.round(remote.positionMs || 0));

      scheduleSeekAfterTrackLoad(posMs);
      await playerStore.getState().playQueue(targetQueue, startIdx);
      if (!remote.isPlaying) {
        playerStore.getState().setIsPlaying(false);
      }
    }

    onNotify('Przełączono odtwarzanie z powrotem na ten komputer');
  }, [bridge, onNotify]);

  const sendPhoneCommand = useCallback(
    async (action: ConnectCommandAction, payload?: Record<string, unknown>) => {
      if (!bridge) {
        return;
      }
      if (action === 'PAUSE') {
        setPhonePlaybackState((prev) => (prev ? { ...prev, isPlaying: false } : prev));
      } else if (action === 'RESUME') {
        setPhonePlaybackState((prev) => (prev ? { ...prev, isPlaying: true } : prev));
      } else if (action === 'SEEK' && typeof payload?.positionMs === 'number') {
        const pos = payload.positionMs;
        setPhonePlaybackState((prev) => (prev ? { ...prev, positionMs: pos } : prev));
      } else if (action === 'SET_VOLUME' && typeof payload?.volume === 'number') {
        const vol = payload.volume;
        setPhonePlaybackState((prev) => (prev ? { ...prev, volume: vol } : prev));
      }
      await bridge.sendPhoneCommand(action, payload);
    },
    [bridge]
  );

  return {
    isAvailable,
    status,
    pendingRequest,
    activeCastDevice: status?.activeCastDevice ?? null,
    isPlayingOnPhone,
    phonePlaybackState,
    setDiscoverable,
    respondToPairRequest,
    disconnectController,
    refreshDevices,
    castToDevice,
    castPause,
    castResume,
    castSeek,
    castSetVolume,
    stopCasting,
    handoffToPhone,
    reclaimFromPhone,
    sendPhoneCommand,
  };
}
