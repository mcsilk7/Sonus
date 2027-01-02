import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {
  PlaylistSummary,
  PopularPlaylistItem,
  Track,
  User,
} from '@sonus/shared';
import { TvFocusable } from '../components/TvFocusable';
import { playQueueOnTv, useTvConnectStore } from '../connect/tvConnectManager';
import { tvApiClient, useTvPlayerStore } from '../lib/sonus';
import { tvColors } from '../theme';

type TvSectionTab = 'home' | 'library';

interface HomeLibraryScreenProps {
  user: User;
  onOpenNowPlaying: () => void;
  onLogout: () => void;
}

export function HomeLibraryScreen({
  user,
  onOpenNowPlaying,
  onLogout,
}: HomeLibraryScreenProps): React.JSX.Element {
  const [tab, setTab] = useState<TvSectionTab>('home');
  const [loading, setLoading] = useState(true);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [forYouTracks, setForYouTracks] = useState<Track[]>([]);
  const [myPlaylists, setMyPlaylists] = useState<PlaylistSummary[]>([]);
  const [likedTracks, setLikedTracks] = useState<Track[]>([]);
  const [popularPlaylists, setPopularPlaylists] = useState<PopularPlaylistItem[]>([]);

  const currentTrack = useTvPlayerStore((s) => s.currentTrack);
  const isPlaying = useTvPlayerStore((s) => s.isPlaying);
  const connectStatus = useTvConnectStore((s) => s.connectionStatus);
  const myDeviceName = useTvConnectStore((s) => s.myDeviceName);

  const loadContent = useCallback(async () => {
    setLoading(true);
    try {
      const [homeRes, playlistsRes, likesRes, popularRes] = await Promise.all([
        tvApiClient.getHomeRecommendations(20).catch(() => null),
        tvApiClient.listPlaylists().catch(() => [] as PlaylistSummary[]),
        tvApiClient.listLikes(0, 30).catch(() => null),
        tvApiClient.getPopularPlaylists('PL').catch(() => null),
      ]);

      let recommended: Track[] = (homeRes?.items ?? []).map((item) => ({
        ...item.track,
        liked: item.isLiked ?? item.track.liked,
      }));
      if (recommended.length === 0) {
        const catalog = await tvApiClient.listTracks(undefined, 0, 20).catch(() => null);
        recommended = catalog?.items ?? [];
      }

      setForYouTracks(recommended);
      setMyPlaylists(playlistsRes ?? []);
      setLikedTracks((likesRes?.items ?? []).map((item) => ({ ...item.track, liked: true })));

      const flatPopular: PopularPlaylistItem[] = [];
      for (const sec of popularRes?.sections ?? []) {
        for (const pl of sec.playlists ?? []) {
          if (pl.playlistId && !flatPopular.some((p) => p.playlistId === pl.playlistId)) {
            flatPopular.push(pl);
          }
        }
      }
      setPopularPlaylists(flatPopular.slice(0, 18));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadContent();
  }, [loadContent]);

  const handlePlayMyPlaylist = async (pl: PlaylistSummary) => {
    setBusyLabel(`Ładowanie playlisty „${pl.name}”…`);
    try {
      const detail = await tvApiClient.getPlaylist(pl.id);
      const tracks = (detail.tracks ?? []).map((item) => item.track);
      if (tracks.length > 0) {
        await playQueueOnTv(tracks, 0);
      }
    } finally {
      setBusyLabel(null);
    }
  };

  const handlePlayPopularPlaylist = async (pl: PopularPlaylistItem) => {
    setBusyLabel(`Ładowanie „${pl.title}”…`);
    try {
      const detail = await tvApiClient.getExplorePlaylist(pl.playlistId, 30);
      const tracks: Track[] = (detail.tracks ?? [])
        .filter((item) => Boolean(item.track?.id))
        .map((item) => ({
          ...item.track,
          id: item.sonusId || item.track.id,
          artistBrowseId: item.artistBrowseId ?? item.track.artistBrowseId ?? null,
          albumBrowseId: item.albumBrowseId ?? item.track.albumBrowseId ?? null,
          liked: Boolean(item.isLiked ?? item.track.liked),
        }));
      if (tracks.length > 0) {
        await playQueueOnTv(tracks, 0);
      }
    } finally {
      setBusyLabel(null);
    }
  };

  return (
    <View style={styles.root}>
      {/* Left 10-foot Navigation Rail */}
      <View style={styles.sidebar}>
        <View style={styles.brandRow}>
          <Image
            source={require('../../assets/icon.png')}
            style={styles.logo}
            resizeMode="contain"
          />
          <View style={{ flex: 1 }}>
            <Text style={styles.brandTitle}>Sonus TV</Text>
            <Text style={styles.brandUser} numberOfLines={1}>
              {user.username}
            </Text>
          </View>
        </View>

        <View style={styles.navGroup}>
          <TvFocusable
            hasTVPreferredFocus={tab === 'home'}
            style={[styles.navBtn, tab === 'home' && styles.navBtnActive]}
            onPress={() => setTab('home')}
          >
            {(focused) => (
              <Text
                style={[
                  styles.navLabel,
                  tab === 'home' && styles.navLabelActive,
                  focused && styles.navLabelFocused,
                ]}
              >
                Start
              </Text>
            )}
          </TvFocusable>

          <TvFocusable
            style={[styles.navBtn, tab === 'library' && styles.navBtnActive]}
            onPress={() => setTab('library')}
          >
            {(focused) => (
              <Text
                style={[
                  styles.navLabel,
                  tab === 'library' && styles.navLabelActive,
                  focused && styles.navLabelFocused,
                ]}
              >
                Biblioteka
              </Text>
            )}
          </TvFocusable>

          {currentTrack ? (
            <TvFocusable
              style={[styles.navBtn, styles.nowPlayingNavBtn]}
              onPress={onOpenNowPlaying}
            >
              {(focused) => (
                <Text
                  style={[
                    styles.navLabel,
                    { color: tvColors.accent },
                    focused && styles.navLabelFocused,
                  ]}
                >
                  {isPlaying ? '● Teraz gra' : '❚❚ Odtwarzacz'}
                </Text>
              )}
            </TvFocusable>
          ) : null}

          <TvFocusable style={styles.navBtn} onPress={() => void loadContent()}>
            {(focused) => (
              <Text style={[styles.navLabel, focused && styles.navLabelFocused]}>
                Odśwież
              </Text>
            )}
          </TvFocusable>
        </View>

        <View style={styles.sidebarFooter}>
          <View style={styles.connectPill}>
            <View
              style={[
                styles.connectDot,
                {
                  backgroundColor:
                    connectStatus === 'connected' ? tvColors.online : tvColors.textMuted,
                },
              ]}
            />
            <Text style={styles.connectText} numberOfLines={2}>
              {connectStatus === 'connected'
                ? `Sonus Connect 2.0\n${myDeviceName}`
                : 'Łączenie z Sonus Connect…'}
            </Text>
          </View>

          <TvFocusable style={styles.logoutBtn} onPress={onLogout}>
            {(focused) => (
              <Text style={[styles.logoutText, focused && { color: tvColors.textPrimary }]}>
                Wyloguj się
              </Text>
            )}
          </TvFocusable>
        </View>
      </View>

      {/* Main Content Area */}
      <View style={styles.main}>
        {busyLabel ? (
          <View style={styles.busyBanner}>
            <ActivityIndicator size="small" color={tvColors.accent} />
            <Text style={styles.busyText}>{busyLabel}</Text>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="large" color={tvColors.accent} />
            <Text style={styles.loadingText}>Wczytywanie Twojej biblioteki…</Text>
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {tab === 'home' ? (
              <>
                <Text style={styles.sectionTitle}>Dla Ciebie</Text>
                <FlatList
                  horizontal
                  data={forYouTracks}
                  keyExtractor={(item) => item.id}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.carouselRow}
                  renderItem={({ item, index }) => (
                    <TvFocusable
                      style={styles.mediaCard}
                      onPress={() => void playQueueOnTv(forYouTracks, index)}
                    >
                      <View style={styles.cardArtWrap}>
                        {item.coverUrl ? (
                          <Image source={{ uri: item.coverUrl }} style={styles.cardArt} />
                        ) : (
                          <View style={styles.cardArtFallback}>
                            <Text style={styles.fallbackGlyph}>♫</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.cardTitle} numberOfLines={1}>
                        {item.title}
                      </Text>
                      <Text style={styles.cardSub} numberOfLines={1}>
                        {item.artist}
                      </Text>
                    </TvFocusable>
                  )}
                />

                {popularPlaylists.length > 0 ? (
                  <>
                    <Text style={[styles.sectionTitle, { marginTop: 28 }]}>
                      Popularne playlisty
                    </Text>
                    <FlatList
                      horizontal
                      data={popularPlaylists}
                      keyExtractor={(item) => item.playlistId}
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.carouselRow}
                      renderItem={({ item }) => (
                        <TvFocusable
                          style={styles.mediaCard}
                          onPress={() => void handlePlayPopularPlaylist(item)}
                        >
                          <View style={styles.cardArtWrap}>
                            {item.thumbnailUrl ? (
                              <Image
                                source={{ uri: item.thumbnailUrl }}
                                style={styles.cardArt}
                              />
                            ) : (
                              <View style={styles.cardArtFallback}>
                                <Text style={styles.fallbackGlyph}>♪</Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.cardTitle} numberOfLines={1}>
                            {item.title}
                          </Text>
                          <Text style={styles.cardSub} numberOfLines={1}>
                            {item.author || 'Playlista'}
                          </Text>
                        </TvFocusable>
                      )}
                    />
                  </>
                ) : null}
              </>
            ) : (
              <>
                <Text style={styles.sectionTitle}>Moje playlisty</Text>
                {myPlaylists.length === 0 ? (
                  <Text style={styles.emptyText}>Brak własnych playlist.</Text>
                ) : (
                  <FlatList
                    horizontal
                    data={myPlaylists}
                    keyExtractor={(item) => item.id}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.carouselRow}
                    renderItem={({ item }) => {
                      const cover = item.coverUrl || item.coverUrls?.[0] || null;
                      return (
                        <TvFocusable
                          style={styles.mediaCard}
                          onPress={() => void handlePlayMyPlaylist(item)}
                        >
                          <View style={styles.cardArtWrap}>
                            {cover ? (
                              <Image source={{ uri: cover }} style={styles.cardArt} />
                            ) : (
                              <View style={styles.cardArtFallback}>
                                <Text style={styles.fallbackGlyph}>♫</Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.cardTitle} numberOfLines={1}>
                            {item.name}
                          </Text>
                          <Text style={styles.cardSub} numberOfLines={1}>
                            {item.trackCount}{' '}
                            {item.trackCount === 1 ? 'utwór' : 'utworów'}
                          </Text>
                        </TvFocusable>
                      );
                    }}
                  />
                )}

                <Text style={[styles.sectionTitle, { marginTop: 28 }]}>Polubione</Text>
                {likedTracks.length === 0 ? (
                  <Text style={styles.emptyText}>Brak polubionych utworów.</Text>
                ) : (
                  <FlatList
                    horizontal
                    data={likedTracks}
                    keyExtractor={(item) => item.id}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.carouselRow}
                    renderItem={({ item, index }) => (
                      <TvFocusable
                        style={styles.mediaCard}
                        onPress={() => void playQueueOnTv(likedTracks, index)}
                      >
                        <View style={styles.cardArtWrap}>
                          {item.coverUrl ? (
                            <Image source={{ uri: item.coverUrl }} style={styles.cardArt} />
                          ) : (
                            <View style={styles.cardArtFallback}>
                              <Text style={styles.fallbackGlyph}>♥</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.cardTitle} numberOfLines={1}>
                          {item.title}
                        </Text>
                        <Text style={styles.cardSub} numberOfLines={1}>
                          {item.artist}
                        </Text>
                      </TvFocusable>
                    )}
                  />
                )}
              </>
            )}
          </ScrollView>
        )}

        {/* Mini Now-Playing bar at bottom when browsing */}
        {currentTrack ? (
          <TvFocusable style={styles.miniBar} scaleOnFocus={1.01} onPress={onOpenNowPlaying}>
            {currentTrack.coverUrl ? (
              <Image source={{ uri: currentTrack.coverUrl }} style={styles.miniArt} />
            ) : (
              <View style={[styles.miniArt, styles.cardArtFallback]}>
                <Text style={{ color: tvColors.accent, fontSize: 18 }}>♫</Text>
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.miniTitle} numberOfLines={1}>
                {currentTrack.title}
              </Text>
              <Text style={styles.miniArtist} numberOfLines={1}>
                {currentTrack.artist}
              </Text>
            </View>
            <Text style={styles.miniHint}>
              {isPlaying ? 'Odtwarzanie · Otwórz pełny ekran →' : 'Pauza · Otwórz pełny ekran →'}
            </Text>
          </TvFocusable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: tvColors.bgBase,
  },
  sidebar: {
    width: 260,
    backgroundColor: tvColors.bgSurface,
    borderRightWidth: 1,
    borderRightColor: tvColors.borderSubtle,
    paddingHorizontal: 22,
    paddingVertical: 30,
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 28,
  },
  logo: {
    width: 44,
    height: 44,
    borderRadius: 11,
  },
  brandTitle: {
    fontSize: 21,
    fontWeight: '800',
    color: tvColors.textPrimary,
  },
  brandUser: {
    fontSize: 13,
    color: tvColors.textSecondary,
  },
  navGroup: {
    gap: 10,
    flex: 1,
  },
  navBtn: {
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderRadius: 14,
    backgroundColor: 'transparent',
  },
  navBtnActive: {
    backgroundColor: tvColors.accentSoft,
  },
  nowPlayingNavBtn: {
    backgroundColor: '#211C28',
  },
  navLabel: {
    fontSize: 18,
    fontWeight: '600',
    color: tvColors.textSecondary,
  },
  navLabelActive: {
    color: tvColors.textPrimary,
    fontWeight: '700',
  },
  navLabelFocused: {
    color: tvColors.textPrimary,
  },
  sidebarFooter: {
    gap: 12,
  },
  connectPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: tvColors.bgCard,
  },
  connectDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  connectText: {
    flex: 1,
    fontSize: 12.5,
    color: tvColors.textSecondary,
    lineHeight: 17,
  },
  logoutBtn: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: '#231D27',
    alignItems: 'center',
  },
  logoutText: {
    fontSize: 15,
    fontWeight: '600',
    color: tvColors.danger,
  },
  main: {
    flex: 1,
    paddingTop: 28,
  },
  busyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 36,
    marginBottom: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: tvColors.bgSurface,
  },
  busyText: {
    color: tvColors.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  loadingText: {
    color: tvColors.textSecondary,
    fontSize: 18,
  },
  scrollContent: {
    paddingHorizontal: 36,
    paddingBottom: 32,
  },
  sectionTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: tvColors.textPrimary,
    marginBottom: 16,
  },
  emptyText: {
    fontSize: 17,
    color: tvColors.textMuted,
    marginBottom: 16,
  },
  carouselRow: {
    gap: 20,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  mediaCard: {
    width: 196,
    backgroundColor: tvColors.bgCard,
    borderRadius: 18,
    padding: 12,
  },
  cardArtWrap: {
    width: 166,
    height: 166,
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 10,
    backgroundColor: tvColors.bgSurface,
  },
  cardArt: {
    width: '100%',
    height: '100%',
  },
  cardArtFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#262436',
  },
  fallbackGlyph: {
    fontSize: 44,
    color: tvColors.accent,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: tvColors.textPrimary,
  },
  cardSub: {
    fontSize: 13.5,
    color: tvColors.textSecondary,
    marginTop: 3,
  },
  miniBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginHorizontal: 36,
    marginBottom: 20,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 18,
    backgroundColor: tvColors.bgSurface,
  },
  miniArt: {
    width: 50,
    height: 50,
    borderRadius: 10,
  },
  miniTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: tvColors.textPrimary,
  },
  miniArtist: {
    fontSize: 13.5,
    color: tvColors.textSecondary,
  },
  miniHint: {
    fontSize: 14,
    fontWeight: '600',
    color: tvColors.accent,
  },
});
