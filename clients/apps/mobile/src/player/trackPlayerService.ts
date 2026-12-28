import TrackPlayer, {
  AppKilledPlaybackBehavior,
  Capability,
  Event,
  State,
  type Track as RNTrack,
} from 'react-native-track-player';
import type { Track } from '@sonus/shared';
import { mobileApiClient, mobileOfflineStore, mobilePlayerStore } from '../lib/sonus';

let playerInitialized = false;
let loadGeneration = 0;
let activeLoadCount = 0;
let lastEndedHandledGen = -1;

/**
 * Rewrites loopback URLs (e.g. `http://localhost:9000/...` from dev MinIO)
 * to the reachable LAN host of `mobileApiClient` when running over Wi-Fi,
 * preserving the original `Host` header for AWS SigV4 signature verification.
 */
function adaptUrlForMobileNetwork(rawUrl: string): {
  url: string;
  headers?: Record<string, string>;
} {
  if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
    return { url: rawUrl };
  }
  const urlMatch = rawUrl.match(/^(https?:\/\/)(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i);
  if (!urlMatch) {
    return { url: rawUrl };
  }
  const apiBase = mobileApiClient.getBaseUrl();
  const apiMatch = apiBase.match(/^https?:\/\/([^/:]+)/i);
  const apiHost = apiMatch?.[1];
  if (!apiHost || apiHost === 'localhost' || apiHost === '127.0.0.1') {
    return { url: rawUrl };
  }

  const scheme = urlMatch[1];
  const origHost = urlMatch[2];
  const port = urlMatch[3] ?? '';
  const rest = urlMatch[4] ?? '';
  return {
    url: `${scheme}${apiHost}${port}${rest}`,
    headers: { Host: `${origHost}${port}` },
  };
}

export function isNativeTrackLoading(): boolean {
  return activeLoadCount > 0;
}

export async function ensureTrackPlayerSetup(): Promise<void> {
  if (playerInitialized) {
    return;
  }

  try {
    await TrackPlayer.setupPlayer();
  } catch {
    // Already initialized (e.g. after Metro fast refresh)
  }
  await TrackPlayer.updateOptions({
    android: {
      appKilledPlaybackBehavior: AppKilledPlaybackBehavior.ContinuePlayback,
    },
    capabilities: [
      Capability.Play,
      Capability.Pause,
      Capability.SkipToNext,
      Capability.SkipToPrevious,
      Capability.SeekTo,
    ],
    compactCapabilities: [
      Capability.Play,
      Capability.Pause,
      Capability.SkipToNext,
    ],
  });
  playerInitialized = true;
}

async function waitForSeekableState(myGen: number, timeoutMs = 2500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (myGen !== loadGeneration) {
      return;
    }
    try {
      const [{ state }, progress] = await Promise.all([
        TrackPlayer.getPlaybackState(),
        TrackPlayer.getProgress(),
      ]);
      if (
        state === State.Playing ||
        state === State.Ready ||
        (state === State.Buffering && progress.duration > 0)
      ) {
        return;
      }
    } catch {
      // Keep waiting briefly until ExoPlayer finishes preparing
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
}

export async function loadAndPlayNativeTrack(
  track: Track,
  audioUrl: string,
  initialPositionMs = 0,
  autoPlay = true
): Promise<void> {
  const myGen = ++loadGeneration;
  activeLoadCount += 1;

  try {
    await ensureTrackPlayerSetup();
    if (myGen !== loadGeneration) {
      return;
    }

    await TrackPlayer.reset();
    if (myGen !== loadGeneration) {
      return;
    }

    // Always prefer local offline `file://` audio & cover artwork (for lock-screen controls!)
    const offlineState = mobileOfflineStore.getState();
    const localUri = await offlineState.getTrackLocalUri(track.id).catch(() => null);
    const localCoverUri = offlineState.getTrackLocalCoverUri(track.id);
    if (myGen !== loadGeneration) {
      return;
    }

    const adapted = localUri ? { url: localUri } : adaptUrlForMobileNetwork(audioUrl);
    const playbackMime = mobilePlayerStore.getState().playback?.mimeType ?? undefined;

    const rnTrack: RNTrack = {
      id: track.id,
      url: adapted.url,
      headers: adapted.headers,
      contentType: playbackMime,
      title: track.title,
      artist: track.artist,
      album: track.album ?? undefined,
      artwork: localCoverUri ?? track.coverUrl ?? undefined,
      duration: track.durationMs > 0 ? track.durationMs / 1000 : undefined,
    };

    await TrackPlayer.add(rnTrack);
    if (myGen !== loadGeneration) {
      return;
    }

    // Start ExoPlayer FIRST so the HTTP media source prepares properly before seeking
    if (autoPlay) {
      await TrackPlayer.play();
    }

    if (initialPositionMs > 500) {
      await waitForSeekableState(myGen, 2500);
      if (myGen !== loadGeneration) {
        return;
      }
      try {
        await TrackPlayer.seekTo(initialPositionMs / 1000);
      } catch {
        // Non-fatal if stream does not support immediate seek
      }
      if (autoPlay && myGen === loadGeneration) {
        await TrackPlayer.play();
      }
    }
  } catch (err) {
    if (myGen === loadGeneration) {
      const msg =
        err instanceof Error ? err.message : 'Nie udało się uruchomić odtwarzania na telefonie';
      mobilePlayerStore.setState({ isPlaying: false, error: msg });
    }
  } finally {
    activeLoadCount = Math.max(0, activeLoadCount - 1);
  }
}

export async function playbackService(): Promise<void> {
  TrackPlayer.addEventListener(Event.RemotePlay, async () => {
    await TrackPlayer.play();
    mobilePlayerStore.getState().setIsPlaying(true);
  });

  TrackPlayer.addEventListener(Event.RemotePause, async () => {
    await TrackPlayer.pause();
    mobilePlayerStore.getState().setIsPlaying(false);
  });

  TrackPlayer.addEventListener(Event.RemoteNext, async () => {
    await mobilePlayerStore.getState().nextTrack(true);
  });

  TrackPlayer.addEventListener(Event.RemotePrevious, async () => {
    await mobilePlayerStore.getState().previousTrack();
  });

  TrackPlayer.addEventListener(Event.RemoteSeek, async (event) => {
    await TrackPlayer.seekTo(event.position);
    mobilePlayerStore.getState().setProgress(event.position * 1000);
  });

  TrackPlayer.addEventListener(Event.PlaybackQueueEnded, async (event) => {
    // Ignore spurious end events fired while resetting/loading the next track
    if (isNativeTrackLoading() || lastEndedHandledGen === loadGeneration) {
      return;
    }
    const storeState = mobilePlayerStore.getState();
    if (!storeState.currentTrack) {
      return;
    }
    // Ignore immediate 0s queue-ended emitted before playback actually started
    if (typeof event?.position === 'number' && event.position <= 0 && storeState.isLoadingTrack) {
      return;
    }

    lastEndedHandledGen = loadGeneration;
    if (storeState.repeatMode === 'ONE') {
      await storeState.handleTrackEnded();
      try {
        await TrackPlayer.seekTo(0);
        await TrackPlayer.play();
      } catch {
        // Ignore seek error
      }
      return;
    }

    await storeState.handleTrackEnded();
  });

  TrackPlayer.addEventListener(Event.PlaybackError, (event) => {
    const detail = event?.message || event?.code || 'Błąd odtwarzania strumienia audio';
    mobilePlayerStore.setState({
      isPlaying: false,
      error: `Błąd audio: ${detail}`,
    });
  });
}
