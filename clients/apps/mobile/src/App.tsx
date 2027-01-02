import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Linking,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import TrackPlayer from 'react-native-track-player';
import {
  extractDeviceUserCode,
  formatDurationMs,
  formatProviderLabel,
  formatRecommendationReason,
  type DownloadedPlaylistRecord,
  type ImportJobResponse,
  type ListeningHistoryItem,
  type PlaylistSummary,
  type RecommendedTrackItem,
  type SavedAlbum,
  type SavedArtist,
  type SourceProvider,
  type Track,
} from '@sonus/shared';
import {
  consumePendingLocalResume,
  handoffBackToPhone,
  mobileConnectStore,
  playTrackSmart,
  sendRemoteCommand,
  startSonusConnect,
  stopSonusConnect,
  subscribeImportUpdates,
  useMobileConnectStore,
} from './connect/connectManager';
import {
  initializeMobileApiUrl,
  mobileApiClient,
  mobileOfflineStore,
  probeMobileConnectivity,
  startMobileNetworkListener,
  useMobileAuthStore,
  useMobileOfflineStore,
  useMobilePlayerStore,
} from './lib/sonus';
import {
  ensureTrackPlayerSetup,
  isNativeTrackLoading,
  loadAndPlayNativeTrack,
} from './player/trackPlayerService';
import { HeartIcon } from './components/HeartIcon';
import { MonitorSpeakerIcon } from './components/MonitorSpeakerIcon';
import {
  PauseIcon,
  PlayIcon,
  PlaylistAddIcon,
  UserProfileIcon,
} from './components/PlaybackIcons';
import { PlaylistCoverCollage } from './components/PlaylistCoverCollage';
import { AddToPlaylistModal } from './screens/AddToPlaylistModal';
import { AlbumScreen, ArtistScreen, ExplorePlaylistScreen } from './screens/ArtistAlbumScreens';
import { AuthScreen } from './screens/AuthScreen';
import { DetailScreen, type MobileCollection } from './screens/DetailScreen';
import { DevicesModal } from './screens/DevicesModal';
import { ImportPlaylistModal } from './screens/ImportPlaylistModal';
import { LinkTvModal } from './screens/LinkTvModal';
import { DownloadsScreen } from './screens/DownloadsScreen';
import { ExploreScreen } from './screens/ExploreScreen';
import { PlayerScreen } from './screens/PlayerScreen';
import { ProfileScreen, SettingsScreen } from './screens/ProfileSettingsScreens';
import { colors, moodTiles } from './theme';

type MainTab = 'start' | 'explore' | 'search' | 'library' | 'player';
type OverlayScreen =
  | 'none'
  | 'player'
  | 'detail'
  | 'profile'
  | 'settings'
  | 'downloads'
  | 'artist'
  | 'album'
  | 'explore-playlist';
type LibraryFilter = 'playlists' | 'downloads' | 'artists' | 'albums';
type SearchFilter = 'ALL' | SourceProvider;

export function App(): React.JSX.Element {
  const user = useMobileAuthStore((s) => s.user);
  const isAuthenticated = useMobileAuthStore((s) => s.isAuthenticated);
  const isBootstrapping = useMobileAuthStore((s) => s.isBootstrapping);
  const bootstrap = useMobileAuthStore((s) => s.bootstrap);
  const logout = useMobileAuthStore((s) => s.logout);

  const localCurrentTrack = useMobilePlayerStore((s) => s.currentTrack);
  const resolvedAudioUrl = useMobilePlayerStore((s) => s.resolvedAudioUrl);
  const localIsPlaying = useMobilePlayerStore((s) => s.isPlaying);
  const togglePlayPause = useMobilePlayerStore((s) => s.togglePlayPause);
  const nextTrack = useMobilePlayerStore((s) => s.nextTrack);
  const syncTrackLiked = useMobilePlayerStore((s) => s.syncTrackLiked);
  const resetPlayer = useMobilePlayerStore((s) => s.reset);

  const activeDeviceId = useMobileConnectStore((s) => s.activeDeviceId);
  const devices = useMobileConnectStore((s) => s.devices);
  const isRemote = useMobileConnectStore((s) => s.isRemoteControlling);
  const remoteState = useMobileConnectStore((s) => s.remoteState);
  const connectNotice = useMobileConnectStore((s) => s.notice);

  const isOnline = useMobileOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useMobileOfflineStore((s) => s.manualOfflineMode);
  const downloadedTracks = useMobileOfflineStore((s) => s.downloadedTracks);
  const downloadedPlaylists = useMobileOfflineStore((s) => s.downloadedPlaylists);
  const downloadQueue = useMobileOfflineStore((s) => s.downloadQueue);
  const pendingHistoryCount = useMobileOfflineStore((s) => s.pendingHistoryEvents.length);
  const downloadTrack = useMobileOfflineStore((s) => s.downloadTrack);
  const cancelDownload = useMobileOfflineStore((s) => s.cancelDownload);
  const removeDownloadedTrack = useMobileOfflineStore((s) => s.removeDownloadedTrack);
  const setManualOfflineMode = useMobileOfflineStore((s) => s.setManualOfflineMode);

  const isEffectiveOffline = !isOnline || manualOfflineMode;
  const activeRemoteDevice = devices.find((d) => d.deviceId === activeDeviceId) ?? null;
  const currentTrack = isRemote ? (remoteState?.currentTrack ?? localCurrentTrack) : localCurrentTrack;
  const isPlaying = isRemote ? Boolean(remoteState?.isPlaying) : localIsPlaying;

  const [tab, setTab] = useState<MainTab>('start');
  const [overlay, setOverlay] = useState<OverlayScreen>('none');
  const [devicesModalVisible, setDevicesModalVisible] = useState(false);
  const [linkTvModalVisible, setLinkTvModalVisible] = useState(false);
  const [importModalVisible, setImportModalVisible] = useState(false);
  const [activeImportJob, setActiveImportJob] = useState<ImportJobResponse | null>(null);
  const notifiedImportJobIdRef = useRef<string | null>(null);
  const [linkTvInitialCode, setLinkTvInitialCode] = useState('');

  // Handle deep links / QR scans (sonus://tv/activate?code=K7M-9P2 or https://.../tv/activate?code=...)
  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }
    const handleIncomingUrl = (url: string | null) => {
      if (!url) {
        return;
      }
      const match = url.match(/[?&]code=([A-Za-z0-9-]+)/i);
      if (match && match[1]) {
        const formatted = extractDeviceUserCode(match[1]);
        if (formatted.replace('-', '').length === 6) {
          setLinkTvInitialCode(formatted);
          setLinkTvModalVisible(true);
        }
      }
    };

    void Linking.getInitialURL().then(handleIncomingUrl).catch(() => {});
    const sub = Linking.addEventListener('url', (event) => {
      handleIncomingUrl(event.url);
    });
    return () => {
      sub.remove();
    };
  }, [isAuthenticated]);

  const linkTvModal = (
    <LinkTvModal
      visible={linkTvModalVisible}
      initialCode={linkTvInitialCode}
      onClose={() => {
        setLinkTvModalVisible(false);
        setLinkTvInitialCode('');
      }}
      onApproved={(code) => {
        mobileConnectStore.getState().setNotice(`Telewizor połączony (kod ${code})`);
      }}
    />
  );
  const [playlistTargetTrack, setPlaylistTargetTrack] = useState<Track | null>(null);
  const [activeCollection, setActiveCollection] = useState<MobileCollection | null>(null);
  const [activeBrowseId, setActiveBrowseId] = useState<string | null>(null);
  const [activeBrowseTitle, setActiveBrowseTitle] = useState<string | undefined>(undefined);

  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [savedArtists, setSavedArtists] = useState<SavedArtist[]>([]);
  const [savedAlbums, setSavedAlbums] = useState<SavedAlbum[]>([]);
  const [likedTracks, setLikedTracks] = useState<Track[]>([]);
  const [history, setHistory] = useState<ListeningHistoryItem[]>([]);
  const [catalogTracks, setCatalogTracks] = useState<Track[]>([]);
  const [homeRecommendations, setHomeRecommendations] = useState<RecommendedTrackItem[]>([]);
  const [coldStart, setColdStart] = useState(false);
  const [refreshingRecs, setRefreshingRecs] = useState(false);

  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('playlists');
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');

  const [query, setQuery] = useState('');
  const [searchFilter, setSearchFilter] = useState<SearchFilter>('ALL');
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [searchSuggestions, setSearchSuggestions] = useState<string[]>([]);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);

  // Debounced 250ms search suggestions autocomplete
  useEffect(() => {
    const trimmed = query.trim();
    if (isEffectiveOffline || tab !== 'search' || trimmed.length < 2) {
      setSearchSuggestions([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void mobileApiClient
        .getSearchSuggestions(trimmed)
        .then((res) => {
          if (active) setSearchSuggestions(res.suggestions ?? []);
        })
        .catch(() => {
          if (active) setSearchSuggestions([]);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, tab, isEffectiveOffline]);

  useEffect(() => {
    const unsubNet = startMobileNetworkListener();
    void (async () => {
      await mobileOfflineStore.getState().hydrate();
      await initializeMobileApiUrl();
      await ensureTrackPlayerSetup();
      await bootstrap();
      if (mobileOfflineStore.getState().isOfflineEffective()) {
        setTab('library');
        setLibraryFilter('downloads');
      }
    })();
    return () => {
      unsubNet();
    };
  }, [bootstrap]);

  const loadHomeRecommendations = useCallback(async () => {
    setRefreshingRecs(true);
    try {
      const recRes = await mobileApiClient.getHomeRecommendations(20);
      setHomeRecommendations(recRes.items ?? []);
      setColdStart(recRes.coldStart);
    } catch {
      // Keep existing list on transient error
    } finally {
      setRefreshingRecs(false);
    }
  }, []);

  const loadUserLibrary = useCallback(async () => {
    try {
      const [plList, savedArtList, savedAlbList, likesRes, histRes, tracksRes, recRes] =
        await Promise.all([
          mobileApiClient.listPlaylists().catch(() => [] as PlaylistSummary[]),
          mobileApiClient.listSavedArtists().catch(() => [] as SavedArtist[]),
          mobileApiClient.listSavedAlbums().catch(() => [] as SavedAlbum[]),
          mobileApiClient.listLikes(0, 100).catch(() => null),
          mobileApiClient.listHistory(0, 30).catch(() => null),
          mobileApiClient.listTracks(undefined, 0, 50).catch(() => null),
          mobileApiClient.getHomeRecommendations(20).catch(() => null),
        ]);
      setPlaylists(plList);
      setSavedArtists(savedArtList);
      setSavedAlbums(savedAlbList);
      if (likesRes) {
        setLikedTracks(likesRes.items.map((i) => i.track));
      }
      if (histRes) {
        setHistory(histRes.items);
      }
      if (tracksRes) {
        setCatalogTracks(tracksRes.items);
      }
      if (recRes) {
        setHomeRecommendations(recRes.items ?? []);
        setColdStart(recRes.coldStart);
      }
    } catch {
      // Handled silently if session expires
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated && !isEffectiveOffline) {
      void loadUserLibrary();
    } else if (!isAuthenticated) {
      setPlaylists([]);
      setSavedArtists([]);
      setSavedAlbums([]);
      setLikedTracks([]);
      setHistory([]);
      setCatalogTracks([]);
      setHomeRecommendations([]);
      setSearchResults([]);
      setOverlay('none');
      setActiveCollection(null);
    }
  }, [isAuthenticated, isEffectiveOffline, loadUserLibrary]);

  useEffect(() => {
    // Never start local TrackPlayer audio when another device is active
    if (mobileConnectStore.getState().isRemoteControlling) {
      void TrackPlayer.pause().catch(() => {});
      return;
    }
    if (localCurrentTrack && resolvedAudioUrl) {
      const { positionMs, autoPlay } = consumePendingLocalResume();
      void loadAndPlayNativeTrack(localCurrentTrack, resolvedAudioUrl, positionMs, autoPlay);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localCurrentTrack?.id, resolvedAudioUrl]);

  useEffect(() => {
    if (!localCurrentTrack || !resolvedAudioUrl || isNativeTrackLoading()) {
      return;
    }
    if (mobileConnectStore.getState().isRemoteControlling) {
      void TrackPlayer.pause().catch(() => {});
      return;
    }
    if (localIsPlaying) {
      void TrackPlayer.play().catch(() => {});
    } else {
      void TrackPlayer.pause().catch(() => {});
    }
  }, [localIsPlaying]);

  const userId = user?.id ?? null;
  const username = user?.username;

  useEffect(() => {
    if (isAuthenticated && userId && !isEffectiveOffline) {
      void startSonusConnect(userId, username);
      return () => {
        stopSonusConnect();
      };
    }
    stopSonusConnect();
    return undefined;
  }, [isAuthenticated, isEffectiveOffline, userId, username]);

  const handleLogout = useCallback(() => {
    stopSonusConnect();
    resetPlayer();
    void TrackPlayer.reset();
    void logout();
  }, [logout, resetPlayer]);

  const handleToggleLike = useCallback(
    async (track: Track) => {
      const nextLiked = !track.liked;
      syncTrackLiked(track.id, nextLiked);
      setSearchResults((prev) =>
        prev.map((t) => (t.id === track.id ? { ...t, liked: nextLiked } : t))
      );
      setCatalogTracks((prev) =>
        prev.map((t) => (t.id === track.id ? { ...t, liked: nextLiked } : t))
      );
      setHomeRecommendations((prev) =>
        prev.map((item) =>
          item.track.id === track.id
            ? { ...item, isLiked: nextLiked, track: { ...item.track, liked: nextLiked } }
            : item
        )
      );
      setActiveCollection((prev) =>
        prev
          ? {
              ...prev,
              tracks: prev.tracks.map((t) =>
                t.id === track.id ? { ...t, liked: nextLiked } : t
              ),
            }
          : null
      );

      try {
        if (nextLiked) {
          await mobileApiClient.likeTrack(track.id);
          setLikedTracks((prev) =>
            prev.some((t) => t.id === track.id) ? prev : [{ ...track, liked: true }, ...prev]
          );
        } else {
          await mobileApiClient.unlikeTrack(track.id);
          setLikedTracks((prev) => prev.filter((t) => t.id !== track.id));
        }
      } catch {
        syncTrackLiked(track.id, !nextLiked);
      }
    },
    [syncTrackLiked]
  );

  const runSearch = async (rawQuery: string, filter: SearchFilter) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearchStatus(null);
      return;
    }
    const providers: SourceProvider[] =
      filter === 'ALL' ? ['YOUTUBE', 'SOUNDCLOUD', 'LOCAL'] : [filter];
    setSearching(true);
    setSearchStatus(null);
    try {
      const res = await mobileApiClient.search(trimmed, providers, 12);
      setSearchResults(res.results);
      if (res.results.length === 0) {
        setSearchStatus(`Brak wyników dla „${trimmed}”`);
      }
    } catch (err) {
      setSearchStatus(err instanceof Error ? err.message : 'Błąd wyszukiwania');
    } finally {
      setSearching(false);
    }
  };

  const handleCreatePlaylist = async () => {
    const trimmed = newPlaylistName.trim();
    if (!trimmed) {
      return;
    }
    try {
      await mobileApiClient.createPlaylist({ name: trimmed, isPublic: false });
      setNewPlaylistName('');
      setCreatingPlaylist(false);
      await loadUserLibrary();
    } catch {
      // Keep form open
    }
  };

  const handleOpenOfflinePlaylist = (saved: DownloadedPlaylistRecord) => {
    const tracks = saved.trackIds
      .map((tid) => downloadedTracks[tid]?.track)
      .filter((t): t is Track => Boolean(t));
    setActiveCollection({
      kind: 'playlist',
      id: saved.id,
      title: saved.name,
      subtitle: `Playlista Offline · ${saved.ownerUsername} · ${tracks.length} utworów`,
      coverUrl: saved.coverUrl,
      tracks,
    });
    setOverlay('detail');
  };

  const handleTrackDownloadTap = (track: Track) => {
    if (downloadedTracks[track.id]) {
      void removeDownloadedTrack(track.id);
      return;
    }
    const task = downloadQueue[track.id];
    if (task && (task.status === 'queued' || task.status === 'downloading')) {
      void cancelDownload(track.id);
      return;
    }
    void downloadTrack(track);
  };

  const handleOpenPlaylist = async (pl: PlaylistSummary) => {
    if (isEffectiveOffline) {
      const saved = downloadedPlaylists[pl.id];
      if (saved) {
        handleOpenOfflinePlaylist(saved);
      }
      return;
    }
    try {
      const detail = await mobileApiClient.getPlaylist(pl.id);
      const tracks = detail.tracks.map((item) => item.track);
      setActiveCollection({
        kind: 'playlist',
        id: detail.id,
        title: detail.name,
        subtitle: `Playlista · ${detail.ownerUsername} · ${tracks.length} utworów`,
        coverUrl: detail.coverUrl,
        tracks,
        playlistDetail: detail,
      });
      setOverlay('detail');
    } catch {
      const saved = downloadedPlaylists[pl.id];
      if (saved) {
        handleOpenOfflinePlaylist(saved);
      }
    }
  };

  const handleDeletePlaylist = async (playlistId: string) => {
    try {
      await mobileApiClient.deletePlaylist(playlistId);
      setOverlay('none');
      setActiveCollection(null);
      await loadUserLibrary();
    } catch {
      // Ignore error
    }
  };

  const applyImportJobUpdate = useCallback(
    (job: ImportJobResponse) => {
      setActiveImportJob(job);
      if (job.status === 'COMPLETED' && notifiedImportJobIdRef.current !== job.jobId) {
        notifiedImportJobIdRef.current = job.jobId;
        void loadUserLibrary();
      } else if (job.status === 'FAILED' && notifiedImportJobIdRef.current !== job.jobId) {
        notifiedImportJobIdRef.current = job.jobId;
      }
    },
    [loadUserLibrary]
  );

  // Resume active import job on launch
  useEffect(() => {
    if (!isAuthenticated || isEffectiveOffline) {
      if (!isAuthenticated) {
        setActiveImportJob(null);
      }
      return;
    }
    let cancelled = false;
    void mobileApiClient
      .getRecentImports()
      .then((jobs) => {
        if (cancelled) return;
        const inProgress = jobs.find(
          (j) => j.status === 'QUEUED' || j.status === 'PROCESSING'
        );
        if (inProgress) {
          setActiveImportJob(inProgress);
        }
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isEffectiveOffline]);

  // Real-time STOMP /user/queue/imports updates
  useEffect(() => {
    return subscribeImportUpdates((job) => {
      setActiveImportJob((prev) => {
        if (prev && prev.jobId !== job.jobId && (prev.status === 'QUEUED' || prev.status === 'PROCESSING')) {
          return prev;
        }
        return job;
      });
      if (job.status === 'COMPLETED' || job.status === 'FAILED') {
        applyImportJobUpdate(job);
      }
    });
  }, [applyImportJobUpdate]);

  // Poll every 2s while an import job is QUEUED / PROCESSING
  useEffect(() => {
    if (
      !isAuthenticated ||
      isEffectiveOffline ||
      !activeImportJob ||
      (activeImportJob.status !== 'QUEUED' && activeImportJob.status !== 'PROCESSING')
    ) {
      return;
    }
    let active = true;
    const jobId = activeImportJob.jobId;
    const timer = setInterval(() => {
      void mobileApiClient
        .getImportJob(jobId)
        .then((fresh) => {
          if (active) {
            applyImportJobUpdate(fresh);
          }
        })
        .catch(() => {
          // Retry on next tick
        });
    }, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [
    isAuthenticated,
    isEffectiveOffline,
    activeImportJob?.jobId,
    activeImportJob?.status,
    applyImportJobUpdate,
  ]);

  const handleOpenPlaylistById = async (playlistId: string) => {
    try {
      const detail = await mobileApiClient.getPlaylist(playlistId);
      const tracks = detail.tracks.map((item) => item.track);
      setActiveCollection({
        kind: 'playlist',
        id: detail.id,
        title: detail.name,
        subtitle: `Playlista · ${detail.ownerUsername} · ${tracks.length} utworów`,
        coverUrl: detail.coverUrl,
        tracks,
        playlistDetail: detail,
      });
      setOverlay('detail');
    } catch {
      await loadUserLibrary();
    }
  };

  const recentUniqueTracks = useMemo(() => {
    const seen = new Set<string>();
    const out: Track[] = [];
    for (const h of history) {
      if (!seen.has(h.track.id)) {
        seen.add(h.track.id);
        out.push(h.track);
      }
      if (out.length >= 8) {
        break;
      }
    }
    return out;
  }, [history]);

  const artistsMap = useMemo(() => {
    const map = new Map<string, Track[]>();
    for (const t of catalogTracks) {
      const key = t.artist || 'Nieznany artysta';
      const arr = map.get(key) ?? [];
      arr.push(t);
      map.set(key, arr);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [catalogTracks]);

  if (isBootstrapping) {
    return (
      <SafeAreaView style={styles.centerScreen}>
        <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
        <View style={styles.bootMark}>
          <Text style={styles.bootGlyph}>♫</Text>
        </View>
        <Text style={styles.bootText}>Ładowanie Sonus...</Text>
      </SafeAreaView>
    );
  }

  if (!isAuthenticated || !user) {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
        <AuthScreen />
      </>
    );
  }

  const addToPlaylistModal = (
    <AddToPlaylistModal
      visible={Boolean(playlistTargetTrack)}
      track={playlistTargetTrack}
      playlists={playlists}
      onClose={() => setPlaylistTargetTrack(null)}
      onPlaylistMutated={loadUserLibrary}
    />
  );

  if (overlay === 'player') {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
        <PlayerScreen
          onClose={() => {
            setOverlay('none');
            if (tab === 'player') {
              setTab('start');
            }
          }}
          onOpenDevices={() => setDevicesModalVisible(true)}
          onToggleLike={handleToggleLike}
          onAddToPlaylist={(t) => setPlaylistTargetTrack(t)}
          onOpenArtist={(browseId) => {
            setActiveBrowseId(browseId);
            setOverlay('artist');
          }}
        />
        <DevicesModal
          visible={devicesModalVisible}
          onClose={() => setDevicesModalVisible(false)}
        />
        {linkTvModal}
        {addToPlaylistModal}
      </>
    );
  }

  if (overlay === 'artist' && activeBrowseId) {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
        <ArtistScreen
          browseId={activeBrowseId}
          onBack={() => setOverlay('none')}
          onOpenArtist={(nextId) => {
            setActiveBrowseId(nextId);
            setOverlay('artist');
          }}
          onOpenAlbum={(albumId) => {
            setActiveBrowseId(albumId);
            setOverlay('album');
          }}
          onToggleLike={handleToggleLike}
          onAddToPlaylist={(t) => setPlaylistTargetTrack(t)}
          onArtistSavedChange={loadUserLibrary}
        />
        {addToPlaylistModal}
      </>
    );
  }

  if (overlay === 'album' && activeBrowseId) {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
        <AlbumScreen
          browseId={activeBrowseId}
          onBack={() => setOverlay('none')}
          onOpenArtist={(artistId) => {
            setActiveBrowseId(artistId);
            setOverlay('artist');
          }}
          onToggleLike={handleToggleLike}
          onAddToPlaylist={(t) => setPlaylistTargetTrack(t)}
          onAlbumSavedChange={loadUserLibrary}
        />
        {addToPlaylistModal}
      </>
    );
  }

  if (overlay === 'explore-playlist' && activeBrowseId) {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
        <ExplorePlaylistScreen
          playlistId={activeBrowseId}
          titleHint={activeBrowseTitle}
          onBack={() => setOverlay('none')}
          onOpenArtist={(artistId) => {
            setActiveBrowseId(artistId);
            setOverlay('artist');
          }}
          onOpenAlbum={(albumId) => {
            setActiveBrowseId(albumId);
            setOverlay('album');
          }}
          onToggleLike={handleToggleLike}
          onAddToPlaylist={(t) => setPlaylistTargetTrack(t)}
          onPlaylistSaved={loadUserLibrary}
        />
        {addToPlaylistModal}
      </>
    );
  }

  if (overlay === 'profile') {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
        <ProfileScreen
          user={user}
          likedCount={likedTracks.length}
          playlistCount={playlists.length}
          historyCount={history.length}
          topArtists={artistsMap.map(([name]) => name)}
          onBack={() => setOverlay('none')}
          onOpenSettings={() => setOverlay('settings')}
          onOpenDownloads={() => setOverlay('downloads')}
          onOpenLinkTv={() => {
            setLinkTvInitialCode('');
            setLinkTvModalVisible(true);
          }}
          onLogout={handleLogout}
        />
        {linkTvModal}
      </>
    );
  }

  if (overlay === 'downloads') {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
        <DownloadsScreen
          onBack={() => setOverlay('none')}
          onOpenSettings={() => setOverlay('settings')}
          onOpenOfflinePlaylist={handleOpenOfflinePlaylist}
        />
      </>
    );
  }

  if (overlay === 'settings') {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
        <SettingsScreen
          onBack={() => setOverlay('profile')}
          onOpenLinkTv={() => {
            setLinkTvInitialCode('');
            setLinkTvModalVisible(true);
          }}
          onLogout={handleLogout}
        />
        {linkTvModal}
      </>
    );
  }

  if (overlay === 'detail' && activeCollection) {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
        <DetailScreen
          collection={activeCollection}
          onBack={() => {
            setOverlay('none');
            setActiveCollection(null);
          }}
          onToggleLike={handleToggleLike}
          onAddToPlaylist={(t) => setPlaylistTargetTrack(t)}
          onDeletePlaylist={handleDeletePlaylist}
        />
        {addToPlaylistModal}
      </>
    );
  }

  const userInitial = (user.username || user.email || 'S').slice(0, 1).toUpperCase();
  const downloadedTrackRecords = Object.values(downloadedTracks).sort((a, b) =>
    b.downloadedAt.localeCompare(a.downloadedAt)
  );
  const downloadedTrackList = downloadedTrackRecords.map((r) => r.track);
  const miniCoverUri = currentTrack
    ? (downloadedTracks[currentTrack.id]?.localCoverUri ?? currentTrack.coverUrl)
    : null;

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />

      {/* Offline Mode top banner */}
      {isEffectiveOffline ? (
        <View style={styles.offlineBanner}>
          <View style={styles.flexOne}>
            <Text style={styles.offlineBannerTitle}>
              Tryb Offline {!isOnline ? '(brak sieci)' : '(ręczny)'}
            </Text>
            <Text style={styles.offlineBannerSub} numberOfLines={1}>
              {downloadedTrackList.length} pobranych utworów
              {pendingHistoryCount > 0 ? ` · ${pendingHistoryCount} do synchronizacji` : ''}
            </Text>
          </View>
          {manualOfflineMode && isOnline ? (
            <TouchableOpacity
              style={styles.offlineBannerBtn}
              onPress={() => void setManualOfflineMode(false)}
            >
              <Text style={styles.offlineBannerBtnText}>Wróć online</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {!isOnline ? (
                <TouchableOpacity
                  style={styles.offlineBannerBtn}
                  onPress={() => {
                    void probeMobileConnectivity().then((ok) => {
                      if (ok) {
                        void bootstrap();
                      }
                    });
                  }}
                >
                  <Text style={styles.offlineBannerBtnText}>Połącz</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                style={styles.offlineBannerBtn}
                onPress={() => setOverlay('downloads')}
              >
                <Text style={styles.offlineBannerBtnText}>Pobrane</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      ) : null}

      <View style={styles.body}>
        {/* ===================== TAB: START (01_Mobile_Start) ===================== */}
        {tab === 'start' ? (
          <ScrollView contentContainerStyle={styles.scrollContent}>
            <View style={styles.startHeader}>
              <View>
                <Text style={styles.greetingSub}>Dzień dobry</Text>
                <Text style={styles.greetingName}>{user.username}</Text>
              </View>
              <View style={styles.headerRightBtns}>
                <TouchableOpacity
                  style={[styles.avatarBtn, isRemote && styles.avatarBtnRemote]}
                  onPress={() => setDevicesModalVisible(true)}
                >
                  <MonitorSpeakerIcon
                    size={17}
                    color={isRemote ? colors.accent : colors.textPrimary}
                  />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.avatarBtn}
                  onPress={() => setOverlay('profile')}
                >
                  <Text style={styles.avatarBtnText}>{userInitial}</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Ostatnio odtwarzane: 104x104 cards */}
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionTitle}>Ostatnio odtwarzane</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.recentRow}>
                  <TouchableOpacity
                    style={styles.recentItem}
                    onPress={() => {
                      setActiveCollection({
                        kind: 'likes',
                        title: 'Ulubione utwory',
                        subtitle: `${likedTracks.length} utworów`,
                        tracks: likedTracks,
                      });
                      setOverlay('detail');
                    }}
                  >
                    <View style={[styles.recentSquare, styles.likedSquare]}>
                      <HeartIcon filled size={34} />
                    </View>
                    <Text style={styles.recentLabel} numberOfLines={1}>
                      Ulubione
                    </Text>
                  </TouchableOpacity>

                  {recentUniqueTracks.map((track) => (
                    <TouchableOpacity
                      key={track.id}
                      style={styles.recentItem}
                      onPress={() => void playTrackSmart(track, recentUniqueTracks)}
                    >
                      <View style={styles.recentSquare}>
                        {track.coverUrl ? (
                          <Image source={{ uri: track.coverUrl }} style={styles.fillImg} />
                        ) : (
                          <Text style={styles.placeholderGlyph}>♫</Text>
                        )}
                      </View>
                      <Text style={styles.recentLabel} numberOfLines={1} ellipsizeMode="tail">
                        {track.title}
                      </Text>
                    </TouchableOpacity>
                  ))}

                  {recentUniqueTracks.length === 0 &&
                    playlists.slice(0, 3).map((pl) => (
                      <TouchableOpacity
                        key={pl.id}
                        style={styles.recentItem}
                        onPress={() => void handleOpenPlaylist(pl)}
                      >
                        <View style={styles.recentSquare}>
                          <PlaylistCoverCollage
                            coverUrl={pl.coverUrl}
                            coverUrls={pl.coverUrls}
                            glyphSize={28}
                          />
                        </View>
                        <Text style={styles.recentLabel} numberOfLines={1}>
                          {pl.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                </View>
              </ScrollView>
            </View>

            {/* DLA CIEBIE warm amber feature card (AI Recommendations) */}
            <TouchableOpacity
              style={styles.forYouCard}
              onPress={() => {
                const forYouTracks =
                  homeRecommendations.length > 0
                    ? homeRecommendations.map((r) => r.track)
                    : catalogTracks;
                if (forYouTracks.length > 0) {
                  setActiveCollection({
                    kind: 'catalog',
                    title: coldStart ? 'Odkryj na start' : 'Odkryj w tym tygodniu',
                    subtitle: coldStart
                      ? `Popularne i odkrycia · ${forYouTracks.length} utworów`
                      : `Rekomendacje AI (pgvector + odkrycia) · ${forYouTracks.length} utworów`,
                    tracks: forYouTracks,
                  });
                  setOverlay('detail');
                } else {
                  setTab('search');
                }
              }}
            >
              <Text style={styles.forYouKicker}>
                DLA CIEBIE {coldStart ? '· NA START' : '· AI'}
              </Text>
              <Text style={styles.forYouTitle}>Odkryj w tym tygodniu</Text>
              <Text style={styles.forYouDesc}>
                {homeRecommendations.length > 0
                  ? coldStart
                    ? `${homeRecommendations.length} popularnych utworów i odkryć dobranych na start`
                    : `${homeRecommendations.length} utworów dobranych do Twojego gustu przez AI`
                  : 'Wyszukaj ulubionych artystów na YouTube, SoundCloud i w R2'}
              </Text>
            </TouchableOpacity>

            {/* Sekcja "Dla Ciebie" z wynikami GET /api/v1/recommendations/home */}
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>Dla Ciebie</Text>
                <TouchableOpacity
                  disabled={refreshingRecs}
                  onPress={() => void loadHomeRecommendations()}
                >
                  <Text style={styles.refreshLink}>
                    {refreshingRecs ? 'Odświeżanie…' : 'Odśwież'}
                  </Text>
                </TouchableOpacity>
              </View>
              {homeRecommendations.length === 0 && catalogTracks.length === 0 ? (
                <TouchableOpacity
                  style={styles.emptyCard}
                  onPress={() => setTab('search')}
                >
                  <Text style={styles.emptyCardText}>
                    Brak rekomendacji — dotknij, aby wyszukać i polubić pierwsze utwory
                  </Text>
                </TouchableOpacity>
              ) : (
                (homeRecommendations.length > 0
                  ? homeRecommendations.slice(0, 8)
                  : catalogTracks.slice(0, 6).map((t) => ({
                      track: t,
                      isLiked: t.liked,
                      score: 0,
                      reason: 'FALLBACK_CATALOG',
                    }))
                ).map((item) => {
                  const list =
                    homeRecommendations.length > 0
                      ? homeRecommendations.map((r) => r.track)
                      : catalogTracks;
                  const isDownloaded = Boolean(downloadedTracks[item.track.id]);
                  const dlTask = downloadQueue[item.track.id];
                  const unavailableOffline = isEffectiveOffline && !isDownloaded;
                  const coverUri =
                    downloadedTracks[item.track.id]?.localCoverUri ?? item.track.coverUrl;
                  return (
                    <TouchableOpacity
                      key={item.track.id}
                      style={[styles.recRow, unavailableOffline && styles.rowDisabled]}
                      disabled={unavailableOffline}
                      onPress={() => void playTrackSmart(item.track, list)}
                    >
                      <View style={styles.recThumb}>
                        {coverUri ? (
                          <Image source={{ uri: coverUri }} style={styles.fillImg} />
                        ) : (
                          <Text style={styles.smallGlyph}>♫</Text>
                        )}
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={styles.recTitle} numberOfLines={1} ellipsizeMode="tail">
                          {item.track.title}
                        </Text>
                        <Text style={styles.recSub} numberOfLines={1} ellipsizeMode="tail">
                          {item.track.artist} · {formatRecommendationReason(item.reason)}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.likeTap}
                        disabled={isEffectiveOffline && !isDownloaded}
                        onPress={() => handleTrackDownloadTap(item.track)}
                      >
                        <Text
                          style={[
                            styles.dlRowGlyph,
                            isDownloaded && { color: colors.success },
                            dlTask && { color: colors.accent },
                          ]}
                        >
                          {dlTask && (dlTask.status === 'queued' || dlTask.status === 'downloading')
                            ? dlTask.status === 'queued'
                              ? '…'
                              : `${dlTask.progress}%`
                            : isDownloaded
                              ? '✓'
                              : '↓'}
                        </Text>
                      </TouchableOpacity>
                      {!isEffectiveOffline ? (
                        <TouchableOpacity
                          style={styles.likeTap}
                          onPress={() => setPlaylistTargetTrack(item.track)}
                        >
                          <PlaylistAddIcon size={15} color={colors.textSecondary} />
                        </TouchableOpacity>
                      ) : null}
                      <TouchableOpacity
                        style={styles.likeTap}
                        disabled={isEffectiveOffline}
                        onPress={() => void handleToggleLike(item.track)}
                      >
                        <HeartIcon filled={Boolean(item.track.liked)} size={16} />
                      </TouchableOpacity>
                      <Text style={styles.durationText}>
                        {formatDurationMs(item.track.durationMs)}
                      </Text>
                    </TouchableOpacity>
                  );
                })
              )}
            </View>
          </ScrollView>
        ) : null}

        {/* ===================== TAB: ODKRYWAJ (Explore v1.4) ===================== */}
        {tab === 'explore' ? (
          <ExploreScreen
            onOpenArtist={(browseId) => {
              setActiveBrowseId(browseId);
              setOverlay('artist');
            }}
            onOpenAlbum={(browseId) => {
              setActiveBrowseId(browseId);
              setOverlay('album');
            }}
            onOpenExplorePlaylist={(playlistId, titleHint) => {
              setActiveBrowseId(playlistId);
              setActiveBrowseTitle(titleHint);
              setOverlay('explore-playlist');
            }}
            onOpenCollection={(col) => {
              setActiveCollection(col);
              setOverlay('detail');
            }}
            onToggleLike={handleToggleLike}
            onAddToPlaylist={(t) => setPlaylistTargetTrack(t)}
          />
        ) : null}

        {/* ===================== TAB: SZUKAJ (06_Mobile_Wyszukiwarka) ===================== */}
        {tab === 'search' ? (
          <View style={styles.screenPad}>
            <Text style={styles.pageTitle}>Szukaj</Text>

            <View style={styles.searchBar}>
              <Text style={styles.searchIcon}>⌕</Text>
              <TextInput
                style={styles.searchInput}
                placeholder="Utwory, artyści, playlisty…"
                placeholderTextColor={colors.textDim}
                value={query}
                onChangeText={setQuery}
                returnKeyType="search"
                onSubmitEditing={() => {
                  setSearchSuggestions([]);
                  void runSearch(query, searchFilter);
                }}
              />
              {query.length > 0 ? (
                <TouchableOpacity
                  onPress={() => {
                    setQuery('');
                    setSearchResults([]);
                    setSearchSuggestions([]);
                    setSearchStatus(null);
                  }}
                >
                  <Text style={styles.clearBtn}>✕</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {/* Debounced 250ms Autocomplete suggestions */}
            {searchSuggestions.length > 0 && searchResults.length === 0 ? (
              <View style={styles.suggestionsBox}>
                {searchSuggestions.slice(0, 6).map((sugg) => (
                  <TouchableOpacity
                    key={sugg}
                    style={styles.suggestionRow}
                    onPress={() => {
                      setQuery(sugg);
                      setSearchSuggestions([]);
                      void runSearch(sugg, searchFilter);
                    }}
                  >
                    <Text style={styles.suggestionText} numberOfLines={1}>
                      ⌕  {sugg}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.chipScroll}
            >
              <View style={styles.chipRow}>
                {(
                  [
                    { key: 'ALL', label: 'Wszystko' },
                    { key: 'YOUTUBE', label: 'YouTube' },
                    { key: 'SOUNDCLOUD', label: 'SoundCloud' },
                    { key: 'LOCAL', label: 'Lokalne' },
                  ] as const
                ).map((chip) => {
                  const active = searchFilter === chip.key;
                  return (
                    <TouchableOpacity
                      key={chip.key}
                      style={[styles.pill, active && styles.pillActive]}
                      onPress={() => {
                        setSearchFilter(chip.key);
                        if (query.trim()) {
                          void runSearch(query, chip.key);
                        }
                      }}
                    >
                      <Text style={[styles.pillText, active && styles.pillTextActive]}>
                        {chip.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>

            {searching ? (
              <Text style={styles.statusText}>Wyszukiwanie…</Text>
            ) : searchStatus ? (
              <Text style={styles.statusText}>{searchStatus}</Text>
            ) : null}

            {searchResults.length > 0 ? (
              <FlatList
                data={searchResults}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ paddingBottom: 110 }}
                renderItem={({ item }) => {
                  const isDownloaded = Boolean(downloadedTracks[item.id]);
                  const dlTask = downloadQueue[item.id];
                  const unavailableOffline = isEffectiveOffline && !isDownloaded;
                  const coverUri =
                    downloadedTracks[item.id]?.localCoverUri ?? item.coverUrl;
                  return (
                    <TouchableOpacity
                      style={[styles.trackRow, unavailableOffline && styles.rowDisabled]}
                      disabled={unavailableOffline}
                      onPress={() => void playTrackSmart(item, searchResults)}
                    >
                      <View style={styles.recThumb}>
                        {coverUri ? (
                          <Image source={{ uri: coverUri }} style={styles.fillImg} />
                        ) : (
                          <Text style={styles.smallGlyph}>♫</Text>
                        )}
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={styles.recTitle} numberOfLines={1}>
                          {item.title}
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <TouchableOpacity
                            disabled={!item.artistBrowseId}
                            onPress={() => {
                              if (item.artistBrowseId) {
                                setActiveBrowseId(item.artistBrowseId);
                                setOverlay('artist');
                              }
                            }}
                          >
                            <Text
                              style={[
                                styles.recSub,
                                item.artistBrowseId ? { color: colors.accentSoftText } : undefined,
                              ]}
                              numberOfLines={1}
                            >
                              {item.artist}
                            </Text>
                          </TouchableOpacity>
                          {item.album && item.albumBrowseId ? (
                            <TouchableOpacity
                              onPress={() => {
                                setActiveBrowseId(item.albumBrowseId!);
                                setOverlay('album');
                              }}
                            >
                              <Text style={styles.recSub} numberOfLines={1}>
                                {' · '}
                                {item.album}
                              </Text>
                            </TouchableOpacity>
                          ) : (
                            <Text style={styles.recSub} numberOfLines={1}>
                              {' · '}
                              {formatProviderLabel(item.sourceProvider)}
                            </Text>
                          )}
                        </View>
                      </View>
                      <TouchableOpacity
                        style={styles.likeTap}
                        disabled={isEffectiveOffline && !isDownloaded}
                        onPress={() => handleTrackDownloadTap(item)}
                      >
                        <Text
                          style={[
                            styles.dlRowGlyph,
                            isDownloaded && { color: colors.success },
                            dlTask && { color: colors.accent },
                          ]}
                        >
                          {dlTask && (dlTask.status === 'queued' || dlTask.status === 'downloading')
                            ? dlTask.status === 'queued'
                              ? '…'
                              : `${dlTask.progress}%`
                            : isDownloaded
                              ? '✓'
                              : '↓'}
                        </Text>
                      </TouchableOpacity>
                      {!isEffectiveOffline ? (
                        <TouchableOpacity
                          style={styles.likeTap}
                          onPress={() => setPlaylistTargetTrack(item)}
                        >
                          <PlaylistAddIcon size={15} color={colors.textSecondary} />
                        </TouchableOpacity>
                      ) : null}
                      <TouchableOpacity
                        style={styles.likeTap}
                        disabled={isEffectiveOffline}
                        onPress={() => void handleToggleLike(item)}
                      >
                        <HeartIcon filled={Boolean(item.liked)} size={16} />
                      </TouchableOpacity>
                      <Text style={styles.durationText}>{formatDurationMs(item.durationMs)}</Text>
                    </TouchableOpacity>
                  );
                }}
              />
            ) : (
              <ScrollView contentContainerStyle={{ paddingBottom: 110 }}>
                <Text style={[styles.sectionTitle, { marginBottom: 12 }]}>
                  Przeglądaj wg nastroju
                </Text>
                <View style={styles.moodGrid}>
                  {moodTiles.map((tile) => (
                    <TouchableOpacity
                      key={tile.label}
                      style={[styles.moodTile, { backgroundColor: tile.bg }]}
                      onPress={() => {
                        setQuery(tile.query);
                        void runSearch(tile.query, searchFilter);
                      }}
                    >
                      <Text style={styles.moodTileText}>{tile.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>
            )}
          </View>
        ) : null}

        {/* ===================== TAB: BIBLIOTEKA (04_Mobile_Biblioteka) ===================== */}
        {tab === 'library' ? (
          <View style={styles.screenPad}>
            <View style={styles.libHeader}>
              <Text style={styles.pageTitle}>Twoja biblioteka</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {!isEffectiveOffline ? (
                  <TouchableOpacity
                    style={styles.importBtn}
                    onPress={() => setImportModalVisible(true)}
                  >
                    <Text style={styles.importBtnText}>↑ Importuj z pliku</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  style={styles.plusBtn}
                  onPress={() => setCreatingPlaylist((prev) => !prev)}
                >
                  <Text style={styles.plusText}>{creatingPlaylist ? '✕' : '+'}</Text>
                </TouchableOpacity>
              </View>
            </View>

            {activeImportJob ? (
              <TouchableOpacity
                style={styles.importBanner}
                onPress={() => setImportModalVisible(true)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.importBannerTitle} numberOfLines={1}>
                    {activeImportJob.playlistName}
                  </Text>
                  <Text style={styles.importBannerSub} numberOfLines={1}>
                    {activeImportJob.status === 'QUEUED'
                      ? 'W kolejce do importu…'
                      : activeImportJob.status === 'PROCESSING'
                        ? `Importowanie: ${activeImportJob.processedCount} / ${activeImportJob.totalCount}`
                        : activeImportJob.status === 'COMPLETED'
                          ? `Zaimportowano ${activeImportJob.matchedCount} / ${activeImportJob.totalCount} utworów`
                          : 'Import nie powiódł się'}
                  </Text>
                </View>
                <Text style={styles.importBannerAction}>Szczegóły</Text>
              </TouchableOpacity>
            ) : null}

            {creatingPlaylist ? (
              <View style={styles.newPlRow}>
                <TextInput
                  style={styles.newPlInput}
                  placeholder="Nazwa nowej playlisty"
                  placeholderTextColor={colors.textSubtle}
                  value={newPlaylistName}
                  onChangeText={setNewPlaylistName}
                  onSubmitEditing={() => void handleCreatePlaylist()}
                />
                <TouchableOpacity
                  style={styles.newPlBtn}
                  onPress={() => void handleCreatePlaylist()}
                >
                  <Text style={styles.newPlBtnText}>Dodaj</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <View style={styles.chipRow}>
              {(
                [
                  { key: 'playlists', label: 'Playlisty' },
                  { key: 'downloads', label: `Pobrane (${downloadedTrackList.length})` },
                  { key: 'artists', label: 'Artyści' },
                  { key: 'albums', label: 'Albumy' },
                ] as const
              ).map((pill) => {
                const active = libraryFilter === pill.key;
                return (
                  <TouchableOpacity
                    key={pill.key}
                    style={[styles.pill, active && styles.pillActive]}
                    onPress={() => setLibraryFilter(pill.key)}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {pill.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <ScrollView contentContainerStyle={{ paddingBottom: 110, marginTop: 14 }}>
              {libraryFilter === 'downloads' ? (
                <>
                  <TouchableOpacity
                    style={styles.libRowFirst}
                    onPress={() => setOverlay('downloads')}
                  >
                    <View style={[styles.libThumb, styles.likedSquare]}>
                      <Text style={styles.libHeart}>↓</Text>
                    </View>
                    <View style={styles.flexOne}>
                      <Text style={styles.recTitle}>Zarządzaj pobranymi</Text>
                      <Text style={styles.recSub}>
                        {downloadedTrackList.length} utworów ·{' '}
                        {Object.keys(downloadedPlaylists).length} playlist
                      </Text>
                    </View>
                  </TouchableOpacity>

                  {Object.values(downloadedPlaylists).map((pl) => (
                    <TouchableOpacity
                      key={pl.id}
                      style={styles.libRow}
                      onPress={() => handleOpenOfflinePlaylist(pl)}
                    >
                      <View style={styles.libThumb}>
                        <Text style={styles.smallGlyph}>♫</Text>
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={styles.recTitle} numberOfLines={1}>
                          {pl.name}
                        </Text>
                        <Text style={styles.recSub}>
                          Playlista Offline · {pl.trackIds.length} utworów
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}

                  {downloadedTrackRecords.map((rec, idx) => (
                    <TouchableOpacity
                      key={rec.track.id}
                      style={styles.libRow}
                      onPress={() => void playTrackSmart(rec.track, downloadedTrackList)}
                    >
                      <View style={styles.libThumb}>
                        {rec.localCoverUri ?? rec.track.coverUrl ? (
                          <Image
                            source={{ uri: (rec.localCoverUri ?? rec.track.coverUrl)! }}
                            style={styles.fillImg}
                          />
                        ) : (
                          <Text style={styles.smallGlyph}>{idx + 1}</Text>
                        )}
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={styles.recTitle} numberOfLines={1}>
                          {rec.track.title}
                        </Text>
                        <Text style={styles.recSub} numberOfLines={1}>
                          {rec.track.artist} · Offline
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </>
              ) : null}

              {libraryFilter === 'playlists' ? (
                <>
                  {/* Pinned Ulubione utwory */}
                  <TouchableOpacity
                    style={styles.libRowFirst}
                    onPress={() => {
                      setActiveCollection({
                        kind: 'likes',
                        title: 'Ulubione utwory',
                        subtitle: `${likedTracks.length} utworów`,
                        tracks: likedTracks,
                      });
                      setOverlay('detail');
                    }}
                  >
                    <View style={[styles.libThumb, styles.likedSquare]}>
                      <HeartIcon filled size={20} />
                    </View>
                    <View style={styles.flexOne}>
                      <Text style={styles.recTitle}>Ulubione utwory</Text>
                      <Text style={styles.recSub}>{likedTracks.length} utworów</Text>
                    </View>
                  </TouchableOpacity>

                  {playlists.map((pl) => (
                    <TouchableOpacity
                      key={pl.id}
                      style={styles.libRow}
                      onPress={() => void handleOpenPlaylist(pl)}
                    >
                      <View style={styles.libThumb}>
                        <PlaylistCoverCollage
                          coverUrl={pl.coverUrl}
                          coverUrls={pl.coverUrls}
                          glyphSize={16}
                        />
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={styles.recTitle} numberOfLines={1}>
                          {pl.name}
                        </Text>
                        <Text style={styles.recSub}>Playlista · {pl.trackCount} utworów</Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </>
              ) : null}

              {libraryFilter === 'artists' ? (
                savedArtists.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyCardText}>
                      Brak zapisanych artystów. Otwórz profil artysty i kliknij „+ Zapisz artystę”.
                    </Text>
                  </View>
                ) : (
                  savedArtists.map((artist, idx) => (
                    <TouchableOpacity
                      key={artist.browseId}
                      style={idx === 0 ? styles.libRowFirst : styles.libRow}
                      onPress={() => {
                        setActiveBrowseId(artist.browseId);
                        setOverlay('artist');
                      }}
                    >
                      <View style={[styles.libThumb, styles.libThumbRound]}>
                        {artist.thumbnailUrl ? (
                          <Image source={{ uri: artist.thumbnailUrl }} style={styles.fillImg} />
                        ) : (
                          <Text style={styles.smallGlyph}>
                            {artist.name.slice(0, 1).toUpperCase()}
                          </Text>
                        )}
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={styles.recTitle} numberOfLines={1}>
                          {artist.name}
                        </Text>
                        <Text style={styles.recSub} numberOfLines={1}>
                          Artysta{artist.subscribers ? ` · ${artist.subscribers}` : ''}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))
                )
              ) : null}

              {libraryFilter === 'albums' ? (
                savedAlbums.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyCardText}>
                      Brak zapisanych albumów. Otwórz dowolny album i kliknij „+ Zapisz album”.
                    </Text>
                  </View>
                ) : (
                  savedAlbums.map((saved, idx) => (
                    <TouchableOpacity
                      key={saved.browseId}
                      style={idx === 0 ? styles.libRowFirst : styles.libRow}
                      onPress={() => {
                        setActiveBrowseId(saved.browseId);
                        setOverlay('album');
                      }}
                    >
                      <View style={styles.libThumb}>
                        {saved.coverUrl ? (
                          <Image source={{ uri: saved.coverUrl }} style={styles.fillImg} />
                        ) : (
                          <Text style={styles.smallGlyph}>◎</Text>
                        )}
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={styles.recTitle} numberOfLines={1}>
                          {saved.title}
                        </Text>
                        <Text style={styles.recSub} numberOfLines={1}>
                          Album · {saved.artist}
                          {saved.year ? ` · ${saved.year}` : ''}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))
                )
              ) : null}
            </ScrollView>
          </View>
        ) : null}
      </View>

      {/* Connection-lost / Handoff notice toast */}
      {connectNotice ? (
        <View style={styles.noticeBanner}>
          <Text style={styles.noticeText} numberOfLines={2}>
            {connectNotice}
          </Text>
          <TouchableOpacity
            onPress={() => mobileConnectStore.getState().setNotice(null)}
          >
            <Text style={styles.noticeDismiss}>OK</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Remote Connect Banner ("Odtwarzanie na: [Urządzenie]") */}
      {isRemote ? (
        <View style={styles.remoteBar}>
          <View style={styles.remoteBarLeft}>
            <View style={styles.remoteDot} />
            <Text style={styles.remoteBarText} numberOfLines={1}>
              {`Odtwarzanie na: ${activeRemoteDevice?.name || 'Urządzenie'}`}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.remoteBarBtn}
            onPress={() => void handoffBackToPhone()}
          >
            <Text style={styles.remoteBarBtnText}>Przełącz na telefon</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Persistent Mini-Player bar above Bottom Nav (works in both Local and Remote mode) */}
      {currentTrack ? (
        <TouchableOpacity
          activeOpacity={0.92}
          style={styles.miniPlayer}
          onPress={() => setOverlay('player')}
        >
          <View style={styles.miniThumb}>
            {miniCoverUri ? (
              <Image source={{ uri: miniCoverUri }} style={styles.fillImg} />
            ) : (
              <Text style={styles.smallGlyph}>♫</Text>
            )}
          </View>
          <View style={styles.flexOne}>
            <Text style={styles.miniTitle} numberOfLines={1}>
              {currentTrack.title}
            </Text>
            <Text style={styles.miniArtist} numberOfLines={1}>
              {currentTrack.artist}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.miniCtrl}
            onPress={() => setDevicesModalVisible(true)}
          >
            <MonitorSpeakerIcon
              size={18}
              color={isRemote ? colors.accent : colors.textSecondary}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.miniCtrl}
            onPress={() => void handleToggleLike(currentTrack)}
          >
            <HeartIcon
              filled={Boolean(currentTrack.liked)}
              size={17}
              innerBg={colors.bgSurface}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.miniPlayBtn}
            onPress={() => {
              if (isRemote) {
                sendRemoteCommand(isPlaying ? 'PAUSE' : 'PLAY');
              } else {
                togglePlayPause();
              }
            }}
          >
            {isPlaying ? (
              <PauseIcon size={14} color={colors.bgBase} />
            ) : (
              <PlayIcon size={14} color={colors.bgBase} />
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.miniCtrl}
            onPress={() => {
              if (isRemote) {
                sendRemoteCommand('NEXT');
              } else {
                void nextTrack(true);
              }
            }}
          >
            <Text style={styles.miniNextIcon}>⏭</Text>
          </TouchableOpacity>
        </TouchableOpacity>
      ) : null}

      <DevicesModal
        visible={devicesModalVisible}
        onClose={() => setDevicesModalVisible(false)}
      />
      <ImportPlaylistModal
        visible={importModalVisible}
        playlists={playlists}
        activeJob={activeImportJob}
        onClose={() => setImportModalVisible(false)}
        onJobStarted={(job) => {
          notifiedImportJobIdRef.current = null;
          setActiveImportJob(job);
        }}
        onClearActiveJob={() => {
          notifiedImportJobIdRef.current = null;
          setActiveImportJob(null);
        }}
        onOpenPlaylist={(playlistId) => {
          void loadUserLibrary();
          void handleOpenPlaylistById(playlistId);
        }}
        onSearchManual={(searchQuery) => {
          setOverlay('none');
          setTab('search');
          setQuery(searchQuery);
          void runSearch(searchQuery, searchFilter);
        }}
      />
      {linkTvModal}
      {addToPlaylistModal}

      {/* Bottom Tab Bar (matching boards 01, 04, 06) */}
      <View style={styles.bottomNav}>
        <TouchableOpacity
          style={styles.navItem}
          onPress={() => setTab('start')}
        >
          <Text style={[styles.navIcon, tab === 'start' && styles.navActive]}>⌂</Text>
          <Text style={[styles.navLabel, tab === 'start' && styles.navActive]}>Start</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.navItem}
          onPress={() => setTab('explore')}
        >
          <Text style={[styles.navIcon, tab === 'explore' && styles.navActive]}>◎</Text>
          <Text style={[styles.navLabel, tab === 'explore' && styles.navActive]}>Odkrywaj</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.navItem}
          onPress={() => setTab('search')}
        >
          <Text style={[styles.navIcon, tab === 'search' && styles.navActive]}>⌕</Text>
          <Text style={[styles.navLabel, tab === 'search' && styles.navActive]}>Szukaj</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.navItem}
          onPress={() => setTab('library')}
        >
          <Text style={[styles.navIcon, tab === 'library' && styles.navActive]}>♫</Text>
          <Text style={[styles.navLabel, tab === 'library' && styles.navActive]}>Biblioteka</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.navItem}
          onPress={() => setOverlay('profile')}
        >
          <View style={{ height: 22, justifyContent: 'center', alignItems: 'center' }}>
            <UserProfileIcon size={17} color={colors.textDim} />
          </View>
          <Text style={styles.navLabel}>Profil</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bgBase },
  body: { flex: 1 },
  flexOne: { flex: 1 },
  fillImg: { width: '100%', height: '100%' },
  centerScreen: {
    flex: 1,
    backgroundColor: colors.bgBase,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  bootMark: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bootGlyph: { fontSize: 24, fontWeight: '800', color: colors.bgBase },
  bootText: { fontSize: 14, color: colors.textDim },

  /* Start Screen */
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 110,
    gap: 26,
  },
  startHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  greetingSub: { fontSize: 13, color: colors.textDim },
  greetingName: { fontSize: 22, fontWeight: '700', color: colors.textPrimary, marginTop: 2 },
  headerRightBtns: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatarBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.bgControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBtnRemote: {
    backgroundColor: colors.accentSurface,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  avatarBtnText: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },
  sectionBlock: { gap: 12 },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
  refreshLink: { fontSize: 13, color: colors.accentSoftText, fontWeight: '600' },
  recentRow: { flexDirection: 'row', gap: 14 },
  recentItem: { width: 104, gap: 6 },
  recentSquare: {
    width: 104,
    height: 104,
    borderRadius: 16,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  likedSquare: {
    backgroundColor: colors.accentSurface,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  recentHeart: { fontSize: 32, color: colors.accent },
  placeholderGlyph: { fontSize: 28, color: colors.textSubtle },
  recentLabel: { fontSize: 12, color: colors.textSecondary, fontWeight: '500' },

  forYouCard: {
    backgroundColor: colors.accentSurface,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    borderRadius: 16,
    padding: 20,
    gap: 6,
  },
  forYouKicker: {
    fontSize: 12,
    color: colors.accentSoftText,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  forYouTitle: { fontSize: 19, fontWeight: '700', color: colors.textPrimary },
  forYouDesc: { fontSize: 13, color: colors.textDim },

  recRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 4,
  },
  recThumb: {
    width: 52,
    height: 52,
    borderRadius: 12,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallGlyph: { fontSize: 18, color: colors.textSubtle },
  recTitle: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  recSub: { fontSize: 13, color: colors.textDim, marginTop: 2 },
  durationText: { fontSize: 12, color: colors.textDim },
  emptyCard: {
    backgroundColor: colors.bgSurface,
    borderRadius: 12,
    padding: 18,
    alignItems: 'center',
  },
  emptyCardText: { fontSize: 13, color: colors.textDim, textAlign: 'center' },

  /* Search & Library Shared */
  screenPad: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 22,
  },
  pageTitle: { fontSize: 22, fontWeight: '700', color: colors.textPrimary, marginBottom: 16 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.bgSurface,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 14,
  },
  searchIcon: { fontSize: 17, color: colors.textDim },
  searchInput: { flex: 1, fontSize: 14, color: colors.textPrimary, padding: 0 },
  clearBtn: { fontSize: 14, color: colors.textDim, paddingHorizontal: 4 },
  chipScroll: { flexGrow: 0, marginBottom: 16 },
  chipRow: { flexDirection: 'row', gap: 10 },
  pill: {
    borderWidth: 1,
    borderColor: colors.borderPill,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 7,
  },
  pillActive: {
    backgroundColor: colors.textPrimary,
    borderColor: colors.textPrimary,
  },
  pillText: { fontSize: 13, color: colors.textSecondary },
  pillTextActive: { color: colors.bgBase, fontWeight: '600' },
  statusText: { fontSize: 13, color: colors.textDim, marginBottom: 10 },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  likeTap: { padding: 4 },
  heartSmall: { fontSize: 17, color: colors.accent },
  moodGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  moodTile: {
    width: '48%',
    height: 88,
    borderRadius: 14,
    justifyContent: 'flex-end',
    padding: 14,
  },
  moodTileText: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },

  /* Library */
  libHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  plusBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusText: { fontSize: 24, color: colors.textPrimary, lineHeight: 26 },
  newPlRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  newPlInput: {
    flex: 1,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderInput,
    borderRadius: 10,
    color: colors.textPrimary,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  newPlBtn: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  newPlBtnText: { color: colors.bgBase, fontWeight: '700', fontSize: 13 },
  libRowFirst: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 8,
  },
  libRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  libThumb: {
    width: 56,
    height: 56,
    borderRadius: 10,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  libThumbRound: { borderRadius: 28 },
  libHeart: { fontSize: 22, color: colors.accent },

  /* Notice & Remote Connect banners */
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginHorizontal: 12,
    marginBottom: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.borderPill,
  },
  noticeText: { flex: 1, fontSize: 12, color: colors.textSecondary },
  noticeDismiss: { fontSize: 12, fontWeight: '700', color: colors.accent },
  remoteBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginHorizontal: 12,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: colors.accentSurface,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  remoteBarLeft: { flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 },
  remoteDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.accent },
  remoteBarText: { flex: 1, fontSize: 12, fontWeight: '600', color: colors.textPrimary },
  remoteBarBtn: {
    borderWidth: 1,
    borderColor: colors.accentBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: 'rgba(20, 19, 26, 0.45)',
  },
  remoteBarBtnText: { fontSize: 11, fontWeight: '600', color: colors.accentSoftText },

  /* Mini-player */
  miniPlayer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 12,
    marginBottom: 8,
    padding: 10,
    borderRadius: 14,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  miniThumb: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: colors.bgControl,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniTitle: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  miniArtist: { fontSize: 12, color: colors.textDim, marginTop: 1 },
  miniCtrl: { padding: 6 },
  miniPlayBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniPlayIcon: { fontSize: 13, color: colors.bgBase, fontWeight: '700' },
  miniNextIcon: { fontSize: 17, color: colors.textPrimary },

  /* Bottom Navigation */
  bottomNav: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 16,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
  },
  navItem: { alignItems: 'center', gap: 3, minWidth: 64 },
  navIcon: { fontSize: 19, color: colors.textDim },
  navLabel: { fontSize: 11, color: colors.textDim },
  navActive: { color: colors.accent },

  /* Offline Mode Banner & Indicators (v1.3) */
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 9,
    backgroundColor: colors.accentSurface,
    borderBottomWidth: 1,
    borderBottomColor: colors.accentBorder,
  },
  offlineBannerTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accentSoftText,
  },
  offlineBannerSub: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 1,
  },
  offlineBannerBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  offlineBannerBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  rowDisabled: {
    opacity: 0.38,
  },
  dlRowGlyph: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textSecondary,
    minWidth: 24,
    textAlign: 'center',
  },
  suggestionsBox: {
    backgroundColor: colors.bgSurface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderPill,
    marginBottom: 10,
    paddingVertical: 4,
  },
  suggestionRow: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  suggestionText: {
    fontSize: 13,
    color: colors.textPrimary,
  },
  importBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderPill,
  },
  importBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  importBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderPill,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 12,
  },
  importBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  importBannerSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  importBannerAction: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
  },
});
