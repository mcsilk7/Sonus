import TrackPlayer, {
  AppKilledPlaybackBehavior,
  Capability,
  Event,
  type Track as RNTrack,
} from 'react-native-track-player';
import type { Track } from '@sonus/shared';
import { mobilePlayerStore } from '../lib/sonus';

let playerInitialized = false;

export async function ensureTrackPlayerSetup(): Promise<void> {
  if (playerInitialized) {
    return;
  }

  await TrackPlayer.setupPlayer();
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

export async function loadAndPlayNativeTrack(track: Track, audioUrl: string): Promise<void> {
  await ensureTrackPlayerSetup();
  await TrackPlayer.reset();

  const rnTrack: RNTrack = {
    id: track.id,
    url: audioUrl,
    title: track.title,
    artist: track.artist,
    album: track.album ?? undefined,
    artwork: track.coverUrl ?? undefined,
    duration: track.durationMs > 0 ? track.durationMs / 1000 : undefined,
  };

  await TrackPlayer.add(rnTrack);
  await TrackPlayer.play();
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

  TrackPlayer.addEventListener(Event.PlaybackQueueEnded, async () => {
    await mobilePlayerStore.getState().handleTrackEnded();
  });
}
