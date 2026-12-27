import React, { useEffect, useState } from 'react';
import {
  FlatList,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import TrackPlayer from 'react-native-track-player';
import {
  formatDurationMs,
  formatProviderLabel,
  type PlaylistSummary,
  type Track,
} from '@sonus/shared';
import {
  mobileApiClient,
  useMobileAuthStore,
  useMobilePlayerStore,
} from './lib/sonus';
import {
  ensureTrackPlayerSetup,
  loadAndPlayNativeTrack,
} from './player/trackPlayerService';

export function App(): React.JSX.Element {
  const user = useMobileAuthStore((s) => s.user);
  const isAuthenticated = useMobileAuthStore((s) => s.isAuthenticated);
  const isBootstrapping = useMobileAuthStore((s) => s.isBootstrapping);
  const authError = useMobileAuthStore((s) => s.error);
  const bootstrap = useMobileAuthStore((s) => s.bootstrap);
  const login = useMobileAuthStore((s) => s.login);
  const logout = useMobileAuthStore((s) => s.logout);

  const currentTrack = useMobilePlayerStore((s) => s.currentTrack);
  const resolvedAudioUrl = useMobilePlayerStore((s) => s.resolvedAudioUrl);
  const isPlaying = useMobilePlayerStore((s) => s.isPlaying);
  const queueLength = useMobilePlayerStore((s) => s.queue.length);
  const playTrack = useMobilePlayerStore((s) => s.playTrack);
  const playQueue = useMobilePlayerStore((s) => s.playQueue);
  const togglePlayPause = useMobilePlayerStore((s) => s.togglePlayPause);
  const nextTrack = useMobilePlayerStore((s) => s.nextTrack);
  const previousTrack = useMobilePlayerStore((s) => s.previousTrack);
  const resetPlayer = useMobilePlayerStore((s) => s.reset);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [tab, setTab] = useState<'search' | 'playlists'>('search');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    void bootstrap();
    void ensureTrackPlayerSetup();
  }, [bootstrap]);

  useEffect(() => {
    if (isAuthenticated) {
      void mobileApiClient
        .listPlaylists()
        .then(setPlaylists)
        .catch(() => {});
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (currentTrack && resolvedAudioUrl) {
      void loadAndPlayNativeTrack(currentTrack, resolvedAudioUrl);
    }
    // Only reload native TrackPlayer when resolvedAudioUrl changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedAudioUrl]);

  useEffect(() => {
    if (!currentTrack || !resolvedAudioUrl) {
      return;
    }
    if (isPlaying) {
      void TrackPlayer.play();
    } else {
      void TrackPlayer.pause();
    }
  }, [isPlaying, currentTrack, resolvedAudioUrl]);

  const handleLogin = async () => {
    try {
      await login({ identifier: identifier.trim(), password });
    } catch {
      // Error displayed via authError
    }
  };

  const handleSearch = async () => {
    if (!query.trim()) {
      return;
    }
    setStatusMessage('Wyszukiwanie...');
    try {
      const res = await mobileApiClient.search(query.trim());
      setResults(res.results);
      setStatusMessage(res.results.length === 0 ? 'Brak wyników' : null);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Błąd wyszukiwania');
    }
  };

  const handlePlayPlaylist = async (playlistId: string) => {
    try {
      const detail = await mobileApiClient.getPlaylist(playlistId);
      const tracks = detail.tracks.map((item) => item.track);
      if (tracks.length > 0) {
        await playQueue(tracks, 0);
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Nie udało się otworzyć playlisty');
    }
  };

  if (isBootstrapping) {
    return (
      <SafeAreaView style={styles.container}>
        <Text style={styles.subtitle}>Ładowanie Sonus...</Text>
      </SafeAreaView>
    );
  }

  if (!isAuthenticated || !user) {
    return (
      <SafeAreaView style={styles.authContainer}>
        <Text style={styles.brand}>Sonus</Text>
        <Text style={styles.subtitle}>Zaloguj się do swojego konta</Text>
        {authError ? <Text style={styles.errorText}>{authError}</Text> : null}
        <TextInput
          style={styles.input}
          placeholder="Email lub nazwa użytkownika"
          placeholderTextColor="#69748b"
          autoCapitalize="none"
          value={identifier}
          onChangeText={setIdentifier}
        />
        <TextInput
          style={styles.input}
          placeholder="Hasło"
          placeholderTextColor="#69748b"
          secureTextEntry
          value={password}
          onChangeText={setPassword}
        />
        <TouchableOpacity style={styles.primaryButton} onPress={() => void handleLogin()}>
          <Text style={styles.primaryButtonText}>Zaloguj się</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.brandSmall}>Sonus · {user.username}</Text>
        <TouchableOpacity
          onPress={() => {
            resetPlayer();
            void TrackPlayer.reset();
            void logout();
          }}
        >
          <Text style={styles.linkText}>Wyloguj</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.tabs}>
        <TouchableOpacity
          style={[styles.tabBtn, tab === 'search' && styles.tabBtnActive]}
          onPress={() => setTab('search')}
        >
          <Text style={styles.tabText}>Wyszukaj</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, tab === 'playlists' && styles.tabBtnActive]}
          onPress={() => setTab('playlists')}
        >
          <Text style={styles.tabText}>Playlisty ({playlists.length})</Text>
        </TouchableOpacity>
      </View>

      {tab === 'search' ? (
        <View style={styles.content}>
          <View style={styles.searchRow}>
            <TextInput
              style={[styles.input, { flex: 1, marginBottom: 0 }]}
              placeholder="Szukaj w YouTube, SoundCloud, Lokalnych..."
              placeholderTextColor="#69748b"
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => void handleSearch()}
            />
            <TouchableOpacity style={styles.searchBtn} onPress={() => void handleSearch()}>
              <Text style={styles.primaryButtonText}>Szukaj</Text>
            </TouchableOpacity>
          </View>
          {statusMessage ? <Text style={styles.subtitle}>{statusMessage}</Text> : null}
          <FlatList
            data={results}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.trackRow}
                onPress={() => void playTrack(item, results)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.trackTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.trackArtist} numberOfLines={1}>
                    {item.artist} · {formatProviderLabel(item.sourceProvider)}
                  </Text>
                </View>
                <Text style={styles.durationText}>{formatDurationMs(item.durationMs)}</Text>
              </TouchableOpacity>
            )}
          />
        </View>
      ) : (
        <FlatList
          style={styles.content}
          data={playlists}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.trackRow}
              onPress={() => void handlePlayPlaylist(item.id)}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.trackTitle}>{item.name}</Text>
                <Text style={styles.trackArtist}>{item.trackCount} utworów</Text>
              </View>
              <Text style={styles.linkText}>Odtwórz</Text>
            </TouchableOpacity>
          )}
        />
      )}

      {currentTrack ? (
        <View style={styles.miniPlayer}>
          <View style={{ flex: 1 }}>
            <Text style={styles.trackTitle} numberOfLines={1}>
              {currentTrack.title}
            </Text>
            <Text style={styles.trackArtist} numberOfLines={1}>
              {currentTrack.artist} · Kolejka: {queueLength}
            </Text>
          </View>
          <View style={styles.controlsRow}>
            <TouchableOpacity style={styles.ctrlBtn} onPress={() => void previousTrack()}>
              <Text style={styles.ctrlText}>⏮</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.ctrlBtn} onPress={togglePlayPause}>
              <Text style={styles.ctrlText}>{isPlaying ? '⏸' : '▶'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.ctrlBtn} onPress={() => void nextTrack(true)}>
              <Text style={styles.ctrlText}>⏭</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0d12', padding: 16 },
  authContainer: { flex: 1, backgroundColor: '#0b0d12', justifyContent: 'center', padding: 24 },
  brand: { fontSize: 32, fontWeight: '800', color: '#10b981', marginBottom: 8 },
  brandSmall: { fontSize: 18, fontWeight: '700', color: '#f3f5f9' },
  subtitle: { fontSize: 14, color: '#9aa4b8', marginBottom: 16 },
  errorText: { color: '#fda4af', marginBottom: 12 },
  input: {
    backgroundColor: '#121620',
    borderColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderRadius: 8,
    color: '#f3f5f9',
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  primaryButton: {
    backgroundColor: '#10b981',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryButtonText: { color: '#03150e', fontWeight: '700', fontSize: 14 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  linkText: { color: '#34d399', fontWeight: '600' },
  tabs: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#121620',
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: 'rgba(16,185,129,0.2)' },
  tabText: { color: '#f3f5f9', fontWeight: '600' },
  content: { flex: 1 },
  searchRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  searchBtn: {
    backgroundColor: '#10b981',
    borderRadius: 8,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomColor: 'rgba(255,255,255,0.06)',
    borderBottomWidth: 1,
    gap: 12,
  },
  trackTitle: { color: '#f3f5f9', fontSize: 14, fontWeight: '600' },
  trackArtist: { color: '#9aa4b8', fontSize: 12, marginTop: 2 },
  durationText: { color: '#69748b', fontSize: 12 },
  miniPlayer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#191f2d',
    borderRadius: 12,
    padding: 12,
    gap: 10,
    marginTop: 8,
  },
  controlsRow: { flexDirection: 'row', gap: 8 },
  ctrlBtn: { padding: 8 },
  ctrlText: { color: '#f3f5f9', fontSize: 18 },
});
