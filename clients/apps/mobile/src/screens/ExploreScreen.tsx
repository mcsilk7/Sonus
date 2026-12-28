import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  formatDurationMs,
  unwrapEnrichedTrack,
  type ExploreChartsResponse,
  type MoodCategoriesResponse,
  type MoodItem,
  type MoodPlaylistItem,
  type PopularPlaylistItem,
  type PopularPlaylistsResponse,
  type Track,
} from '@sonus/shared';
import { HeartIcon } from '../components/HeartIcon';
import { PlayIcon, PlaylistAddIcon } from '../components/PlaybackIcons';
import { playQueueSmart } from '../connect/connectManager';
import { mobileApiClient, useMobileOfflineStore } from '../lib/sonus';
import { colors } from '../theme';
import type { MobileCollection } from './DetailScreen';

interface ExploreScreenProps {
  onOpenArtist: (browseId: string) => void;
  onOpenAlbum: (browseId: string) => void;
  onOpenExplorePlaylist: (playlistId: string, titleHint?: string) => void;
  onOpenCollection: (collection: MobileCollection) => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist?: (track: Track) => void;
}

export function ExploreScreen({
  onOpenArtist,
  onOpenAlbum,
  onOpenExplorePlaylist,
  onToggleLike,
  onAddToPlaylist,
}: ExploreScreenProps): React.JSX.Element {
  const [country, setCountry] = useState<'PL' | 'ZZ'>('PL');
  const [charts, setCharts] = useState<ExploreChartsResponse | null>(null);
  const [popularPlaylists, setPopularPlaylists] = useState<PopularPlaylistsResponse | null>(null);
  const [moods, setMoods] = useState<MoodCategoriesResponse | null>(null);
  const [selectedMood, setSelectedMood] = useState<MoodItem | null>(null);
  const [moodPlaylists, setMoodPlaylists] = useState<MoodPlaylistItem[]>([]);
  const [loadingCharts, setLoadingCharts] = useState(true);
  const [loadingPopular, setLoadingPopular] = useState(true);
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const [busyPlaylistId, setBusyPlaylistId] = useState<string | null>(null);

  const isOnline = useMobileOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useMobileOfflineStore((s) => s.manualOfflineMode);
  const isEffectiveOffline = !isOnline || manualOfflineMode;

  useEffect(() => {
    if (isEffectiveOffline) {
      setLoadingCharts(false);
      setLoadingPopular(false);
      return;
    }
    let active = true;
    setLoadingCharts(true);
    setLoadingPopular(true);
    void mobileApiClient
      .getExploreCharts(country)
      .then((res) => {
        if (active) setCharts(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingCharts(false);
      });

    void mobileApiClient
      .getPopularPlaylists(country)
      .then((res) => {
        if (active) setPopularPlaylists(res);
      })
      .catch(() => {
        if (active) setPopularPlaylists(null);
      })
      .finally(() => {
        if (active) setLoadingPopular(false);
      });

    return () => {
      active = false;
    };
  }, [country, isEffectiveOffline]);

  useEffect(() => {
    if (isEffectiveOffline) {
      return;
    }
    let active = true;
    void mobileApiClient
      .getExploreMoods()
      .then((res) => {
        if (active) setMoods(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isEffectiveOffline]);

  const handleSelectMood = async (item: MoodItem) => {
    setSelectedMood(item);
    setLoadingPlaylists(true);
    setMoodPlaylists([]);
    try {
      const res = await mobileApiClient.getExploreMoodPlaylists(item.params);
      setMoodPlaylists(res.playlists ?? []);
    } catch {
      setMoodPlaylists([]);
    } finally {
      setLoadingPlaylists(false);
    }
  };

  const handleOpenPlaylist = async (
    pl: MoodPlaylistItem | PopularPlaylistItem,
    playNow: boolean
  ) => {
    if (!playNow) {
      onOpenExplorePlaylist(pl.playlistId, pl.title);
      return;
    }
    setBusyPlaylistId(pl.playlistId);
    try {
      const detail = await mobileApiClient.getExplorePlaylist(pl.playlistId, 35);
      const tracks = detail.tracks.map(unwrapEnrichedTrack);
      if (tracks.length > 0) {
        await playQueueSmart(tracks, 0);
      }
    } finally {
      setBusyPlaylistId(null);
    }
  };

  if (isEffectiveOffline) {
    return (
      <View style={styles.offlineWrap}>
        <Text style={styles.offlineTitle}>Zakładka Odkrywaj wymaga sieci</Text>
        <Text style={styles.offlineSub}>
          Przejdź do Biblioteki → Pobrane, aby słuchać muzyki offline.
        </Text>
      </View>
    );
  }

  const chartTracks: Track[] = (charts?.songs ?? []).slice(0, 12).map(unwrapEnrichedTrack);

  return (
    <ScrollView contentContainerStyle={styles.scrollContent}>
      <View style={styles.headerRow}>
        <Text style={styles.pageTitle}>Odkrywaj</Text>
        <View style={styles.countryRow}>
          <TouchableOpacity
            style={[styles.pill, country === 'PL' && styles.pillActive]}
            onPress={() => setCountry('PL')}
          >
            <Text style={[styles.pillText, country === 'PL' && styles.pillTextActive]}>PL</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.pill, country === 'ZZ' && styles.pillActive]}
            onPress={() => setCountry('ZZ')}
          >
            <Text style={[styles.pillText, country === 'ZZ' && styles.pillTextActive]}>
              Global
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Popular Playlists Sections */}
      {loadingPopular ? (
        <ActivityIndicator color={colors.accent} style={{ marginVertical: 14 }} />
      ) : (
        (popularPlaylists?.sections ?? []).map((sec) => (
          <View key={sec.id} style={styles.section}>
            <Text style={styles.sectionTitle}>{sec.title}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.hRow}>
                {sec.playlists.map((pl) => {
                  const busy = busyPlaylistId === pl.playlistId;
                  return (
                    <TouchableOpacity
                      key={pl.playlistId}
                      style={styles.popCard}
                      onPress={() => void handleOpenPlaylist(pl, false)}
                    >
                      <View style={styles.popThumb}>
                        {pl.thumbnailUrl ? (
                          <Image source={{ uri: pl.thumbnailUrl }} style={styles.fillImg} />
                        ) : (
                          <Text style={styles.smallGlyph}>♫</Text>
                        )}
                        {pl.badge ? (
                          <View style={styles.popBadge}>
                            <Text style={styles.popBadgeText} numberOfLines={1}>
                              {pl.badge}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.popTitle} numberOfLines={1}>
                        {pl.title}
                      </Text>
                      <Text style={styles.popSub} numberOfLines={1}>
                        {pl.author || 'YouTube Music'}
                      </Text>
                      <TouchableOpacity
                        style={styles.popPlayBtn}
                        disabled={busy}
                        onPress={() => void handleOpenPlaylist(pl, true)}
                      >
                        <Text style={styles.popPlayText}>
                          {busy ? '…' : '▶ Odtwórz'}
                        </Text>
                      </TouchableOpacity>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        ))
      )}

      {/* Top Songs */}
      <View style={styles.section}>
        <View style={styles.secHeader}>
          <Text style={styles.sectionTitle}>
            Top Listy ({country === 'PL' ? 'Polska' : 'Świat'})
          </Text>
          {chartTracks.length > 0 ? (
            <TouchableOpacity onPress={() => void playQueueSmart(chartTracks, 0)}>
              <Text style={styles.playAllLink}>▶ Odtwórz</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {loadingCharts ? (
          <ActivityIndicator color={colors.accent} style={{ marginVertical: 20 }} />
        ) : (
          chartTracks.map((track, idx) => (
            <TouchableOpacity
              key={track.id}
              style={styles.trackRow}
              onPress={() => void playQueueSmart(chartTracks, idx)}
            >
              <Text style={styles.rankText}>{idx + 1}</Text>
              <View style={styles.thumb}>
                {track.coverUrl ? (
                  <Image source={{ uri: track.coverUrl }} style={styles.fillImg} />
                ) : (
                  <Text style={styles.smallGlyph}>♫</Text>
                )}
              </View>
              <View style={styles.flexOne}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {track.title}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <TouchableOpacity
                    disabled={!track.artistBrowseId}
                    onPress={() => {
                      if (track.artistBrowseId) onOpenArtist(track.artistBrowseId);
                    }}
                  >
                    <Text
                      style={[
                        styles.rowSub,
                        track.artistBrowseId ? { color: colors.accentSoftText } : undefined,
                      ]}
                      numberOfLines={1}
                    >
                      {track.artist}
                    </Text>
                  </TouchableOpacity>
                  {track.album && track.albumBrowseId ? (
                    <TouchableOpacity onPress={() => onOpenAlbum(track.albumBrowseId!)}>
                      <Text style={styles.rowSub} numberOfLines={1}>
                        {' · '}
                        {track.album}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
              {onAddToPlaylist ? (
                <TouchableOpacity style={styles.tapBtn} onPress={() => onAddToPlaylist(track)}>
                  <PlaylistAddIcon size={15} color={colors.textSecondary} />
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity style={styles.tapBtn} onPress={() => void onToggleLike(track)}>
                <HeartIcon filled={Boolean(track.liked)} size={16} />
              </TouchableOpacity>
              <Text style={styles.durText}>{formatDurationMs(track.durationMs)}</Text>
            </TouchableOpacity>
          ))
        )}
      </View>

      {/* Top Artists */}
      {charts && charts.artists.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Top Artyści</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.hRow}>
              {charts.artists.slice(0, 10).map((artist) => (
                <TouchableOpacity
                  key={artist.browseId}
                  style={styles.artistCard}
                  onPress={() => onOpenArtist(artist.browseId)}
                >
                  <View style={styles.artistAvatar}>
                    {artist.thumbnailUrl ? (
                      <Image source={{ uri: artist.thumbnailUrl }} style={styles.fillImg} />
                    ) : (
                      <Text style={styles.smallGlyph}>{artist.name.slice(0, 1).toUpperCase()}</Text>
                    )}
                  </View>
                  <Text style={styles.artistName} numberOfLines={1}>
                    {artist.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
        </View>
      ) : null}

      {/* Mood Categories & Playlists */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Nastroje i gatunki</Text>
        {(moods?.sections ?? []).map((sec) => (
          <View key={sec.title} style={{ gap: 8, marginBottom: 12 }}>
            <Text style={styles.kicker}>{sec.title.toUpperCase()}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.chipRow}>
                {sec.items.map((item) => {
                  const active = selectedMood?.params === item.params;
                  return (
                    <TouchableOpacity
                      key={`${sec.title}-${item.params}`}
                      style={[styles.moodChip, active && styles.moodChipActive]}
                      onPress={() => void handleSelectMood(item)}
                    >
                      <Text style={[styles.moodChipText, active && { color: colors.accentSoftText }]}>
                        {item.title}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        ))}

        {selectedMood ? (
          <View style={styles.moodResultBox}>
            <Text style={styles.kicker}>PLAYLISTY: {selectedMood.title.toUpperCase()}</Text>
            {loadingPlaylists ? (
              <ActivityIndicator color={colors.accent} style={{ marginVertical: 14 }} />
            ) : (
              moodPlaylists.slice(0, 10).map((pl) => {
                const busy = busyPlaylistId === pl.playlistId;
                return (
                  <View key={pl.playlistId} style={styles.plRow}>
                    <TouchableOpacity
                      style={styles.plMain}
                      disabled={busy}
                      onPress={() => void handleOpenPlaylist(pl, false)}
                    >
                      <View style={styles.thumb}>
                        {pl.thumbnailUrl ? (
                          <Image source={{ uri: pl.thumbnailUrl }} style={styles.fillImg} />
                        ) : (
                          <Text style={styles.smallGlyph}>♫</Text>
                        )}
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {pl.title}
                        </Text>
                        {pl.author ? (
                          <Text style={styles.rowSub} numberOfLines={1}>
                            {pl.author}
                          </Text>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.playSmallBtn}
                      disabled={busy}
                      onPress={() => void handleOpenPlaylist(pl, true)}
                    >
                      {busy ? (
                        <Text style={styles.playSmallText}>…</Text>
                      ) : (
                        <PlayIcon size={13} color={colors.accent} />
                      )}
                    </TouchableOpacity>
                  </View>
                );
              })
            )}
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 130, gap: 22 },
  offlineWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 8 },
  offlineTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
  offlineSub: { fontSize: 13, color: colors.textDim, textAlign: 'center' },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pageTitle: { fontSize: 22, fontWeight: '700', color: colors.textPrimary },
  countryRow: { flexDirection: 'row', gap: 8 },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderPill,
  },
  pillActive: { backgroundColor: colors.accentSurface, borderColor: colors.accentBorder },
  pillText: { fontSize: 12, color: colors.textSecondary, fontWeight: '600' },
  pillTextActive: { color: colors.accentSoftText },
  section: { gap: 10 },
  secHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
  playAllLink: { fontSize: 13, fontWeight: '700', color: colors.accent },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  rankText: { width: 20, fontSize: 12, fontWeight: '700', color: colors.textDim },
  thumb: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fillImg: { width: '100%', height: '100%' },
  smallGlyph: { fontSize: 16, color: colors.textSubtle },
  flexOne: { flex: 1 },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  rowSub: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  tapBtn: { padding: 4 },
  heartText: { fontSize: 15, color: colors.accent },
  durText: { fontSize: 12, color: colors.textDim, width: 36, textAlign: 'right' },
  hRow: { flexDirection: 'row', gap: 12 },
  artistCard: { width: 88, alignItems: 'center', gap: 6 },
  artistAvatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artistName: { fontSize: 12, fontWeight: '600', color: colors.textPrimary, textAlign: 'center' },
  kicker: { fontSize: 11, fontWeight: '700', color: colors.textSubtle, letterSpacing: 0.6 },
  chipRow: { flexDirection: 'row', gap: 8 },
  moodChip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  moodChipActive: { backgroundColor: colors.accentSurface, borderColor: colors.accentBorder },
  moodChipText: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  moodResultBox: {
    marginTop: 6,
    padding: 12,
    borderRadius: 14,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    gap: 8,
  },
  plRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  plMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  playSmallBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.bgControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playSmallText: { fontSize: 12, color: colors.accent, fontWeight: '700' },
  popCard: {
    width: 148,
    backgroundColor: colors.bgSurface,
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    gap: 6,
  },
  popThumb: {
    width: 128,
    height: 128,
    borderRadius: 10,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  popBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    maxWidth: 114,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(20, 19, 26, 0.85)',
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  popBadgeText: { fontSize: 10, fontWeight: '700', color: colors.accentSoftText },
  popTitle: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
  popSub: { fontSize: 11, color: colors.textDim },
  popPlayBtn: {
    marginTop: 2,
    borderRadius: 999,
    paddingVertical: 6,
    backgroundColor: colors.bgControl,
    alignItems: 'center',
  },
  popPlayText: { fontSize: 11, fontWeight: '700', color: colors.accentSoftText },
});
