import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, StatusBar, StyleSheet, View } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import TrackPlayer from 'react-native-track-player';
import type { AuthResponse } from '@sonus/shared';
import {
  consumePendingTvResume,
  startTvSonusConnect,
  stopTvSonusConnect,
  tvConnectStore,
} from './connect/tvConnectManager';
import {
  tvAuthStore,
  tvPlayerStore,
  useTvAuthStore,
  useTvPlayerStore,
} from './lib/sonus';
import { isTvTrackLoading, loadAndPlayTvTrack } from './player/trackPlayerService';
import { HomeLibraryScreen } from './screens/HomeLibraryScreen';
import { NowPlayingScreen } from './screens/NowPlayingScreen';
import { PairingScreen } from './screens/PairingScreen';
import { tvColors } from './theme';

type TvRoute = 'home' | 'nowPlaying';
const KEEP_AWAKE_TAG = 'sonus-tv-playback';

export function App(): React.JSX.Element {
  const user = useTvAuthStore((s) => s.user);
  const isAuthenticated = useTvAuthStore((s) => s.isAuthenticated);
  const isBootstrapping = useTvAuthStore((s) => s.isBootstrapping);
  const bootstrap = useTvAuthStore((s) => s.bootstrap);
  const logout = useTvAuthStore((s) => s.logout);

  const currentTrack = useTvPlayerStore((s) => s.currentTrack);
  const resolvedAudioUrl = useTvPlayerStore((s) => s.resolvedAudioUrl);
  const isPlaying = useTvPlayerStore((s) => s.isPlaying);
  const resetPlayer = useTvPlayerStore((s) => s.reset);

  const [route, setRoute] = useState<TvRoute>('home');

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Keep TV screen awake whenever audio is actively playing (prevents screensaver / sleep)
  useEffect(() => {
    if (isPlaying) {
      void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    } else {
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    }
    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, [isPlaying]);

  // Load new track into TrackPlayer whenever resolvedAudioUrl changes
  useEffect(() => {
    if (tvConnectStore.getState().isRemoteControlling) {
      void TrackPlayer.pause().catch(() => {});
      return;
    }
    if (currentTrack && resolvedAudioUrl) {
      const { positionMs, autoPlay } = consumePendingTvResume();
      void loadAndPlayTvTrack(currentTrack, resolvedAudioUrl, positionMs, autoPlay);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrack?.id, resolvedAudioUrl]);

  // Sync play/pause state with TrackPlayer
  useEffect(() => {
    if (!currentTrack || !resolvedAudioUrl || isTvTrackLoading()) {
      return;
    }
    if (tvConnectStore.getState().isRemoteControlling) {
      void TrackPlayer.pause().catch(() => {});
      return;
    }
    if (isPlaying) {
      void TrackPlayer.play().catch(() => {});
    } else {
      void TrackPlayer.pause().catch(() => {});
    }
  }, [currentTrack, isPlaying, resolvedAudioUrl]);

  // Start Sonus Connect 2.0 receiver (type: 'TV') after login
  const userId = user?.id ?? null;
  const username = user?.username;
  useEffect(() => {
    if (isAuthenticated && userId) {
      void startTvSonusConnect(userId, username, () => {
        setRoute('nowPlaying');
      });
      return () => {
        stopTvSonusConnect();
      };
    }
    stopTvSonusConnect();
    return undefined;
  }, [isAuthenticated, userId, username]);

  // Hardware remote Back button navigates from Now Playing back to Home/Library
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (route === 'nowPlaying') {
        setRoute('home');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [route]);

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
    stopTvSonusConnect();
    resetPlayer();
    void TrackPlayer.reset().catch(() => {});
    void logout();
    setRoute('home');
  }, [logout, resetPlayer]);

  if (isBootstrapping) {
    return (
      <View style={styles.boot}>
        <StatusBar hidden />
        <ActivityIndicator size="large" color={tvColors.accent} />
      </View>
    );
  }

  if (!isAuthenticated || !user) {
    return (
      <>
        <StatusBar hidden />
        <PairingScreen onAuthenticated={handlePaired} />
      </>
    );
  }

  return (
    <>
      <StatusBar hidden />
      {route === 'nowPlaying' ? (
        <NowPlayingScreen onBack={() => setRoute('home')} onLogout={handleLogout} />
      ) : (
        <HomeLibraryScreen
          user={user}
          onOpenNowPlaying={() => setRoute('nowPlaying')}
          onLogout={handleLogout}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  boot: {
    flex: 1,
    backgroundColor: tvColors.bgBase,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
