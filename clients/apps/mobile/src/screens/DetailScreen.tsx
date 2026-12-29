import React from 'react';
import {
  FlatList,
  Image,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { formatDurationMs, type PlaylistDetail, type Track } from '@sonus/shared';
import { HeartIcon } from '../components/HeartIcon';
import { PlayIcon, PlaylistAddIcon } from '../components/PlaybackIcons';
import { PlaylistCoverCollage } from '../components/PlaylistCoverCollage';
import { playQueueSmart, useMobileConnectStore } from '../connect/connectManager';
import { useMobileOfflineStore, useMobilePlayerStore } from '../lib/sonus';
import { colors } from '../theme';

export interface MobileCollection {
  kind: 'playlist' | 'likes' | 'album' | 'artist' | 'catalog';
  id?: string;
  title: string;
  subtitle: string;
  coverUrl?: string | null;
  tracks: Track[];
  playlistDetail?: PlaylistDetail;
}

interface DetailScreenProps {
  collection: MobileCollection;
  onBack: () => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist?: (track: Track) => void;
  onDeletePlaylist?: (playlistId: string) => Promise<void>;
}

export function DetailScreen({
  collection,
  onBack,
  onToggleLike,
  onAddToPlaylist,
  onDeletePlaylist,
}: DetailScreenProps): React.JSX.Element {
  const localCurrentTrack = useMobilePlayerStore((s) => s.currentTrack);
  const shuffle = useMobilePlayerStore((s) => s.shuffle);
  const toggleShuffle = useMobilePlayerStore((s) => s.toggleShuffle);
  const activeDeviceId = useMobileConnectStore((s) => s.activeDeviceId);
  const selfDeviceId = useMobileConnectStore((s) => s.selfDeviceId);
  const activeCastDevice = useMobileConnectStore((s) => s.activeCastDevice);
  const remoteTrack = useMobileConnectStore((s) => s.remotePlaybackState?.currentTrack ?? null);
  const isRemote = Boolean(
    activeCastDevice || (activeDeviceId && selfDeviceId && activeDeviceId !== selfDeviceId)
  );

  const isOnline = useMobileOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useMobileOfflineStore((s) => s.manualOfflineMode);
  const downloadedTracks = useMobileOfflineStore((s) => s.downloadedTracks);
  const downloadedPlaylists = useMobileOfflineStore((s) => s.downloadedPlaylists);
  const downloadQueue = useMobileOfflineStore((s) => s.downloadQueue);
  const downloadTrack = useMobileOfflineStore((s) => s.downloadTrack);
  const downloadPlaylist = useMobileOfflineStore((s) => s.downloadPlaylist);
  const cancelDownload = useMobileOfflineStore((s) => s.cancelDownload);
  const removeDownloadedTrack = useMobileOfflineStore((s) => s.removeDownloadedTrack);
  const removeDownloadedPlaylist = useMobileOfflineStore((s) => s.removeDownloadedPlaylist);

  const isEffectiveOffline = !isOnline || manualOfflineMode;
  const currentTrack = isRemote ? (remoteTrack ?? localCurrentTrack) : localCurrentTrack;

  const trackCoverUrls = collection.tracks.map(
    (t) => downloadedTracks[t.id]?.localCoverUri ?? t.coverUrl
  );
  const cover =
    collection.coverUrl ??
    trackCoverUrls.find(Boolean) ??
    null;

  const downloadedCount = collection.tracks.filter((t) => Boolean(downloadedTracks[t.id])).length;
  const activeCount = collection.tracks.filter((t) => {
    const task = downloadQueue[t.id];
    return task && (task.status === 'queued' || task.status === 'downloading');
  }).length;
  const allDownloaded =
    collection.tracks.length > 0 && downloadedCount === collection.tracks.length;
  const isSavedOfflinePlaylist = Boolean(collection.id && downloadedPlaylists[collection.id]);

  const playableTracks = isEffectiveOffline
    ? collection.tracks.filter((t) => Boolean(downloadedTracks[t.id]))
    : collection.tracks;

  const handleDownloadCollection = () => {
    if (collection.kind === 'playlist' && collection.id) {
      if (allDownloaded && isSavedOfflinePlaylist) {
        void removeDownloadedPlaylist(collection.id, true);
        return;
      }
      if (collection.playlistDetail) {
        void downloadPlaylist(collection.playlistDetail);
        return;
      }
    }
    for (const track of collection.tracks) {
      if (!downloadedTracks[track.id]) {
        void downloadTrack(track);
      }
    }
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

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.iconBtn} onPress={onBack}>
          <Text style={styles.topIcon}>‹</Text>
        </TouchableOpacity>
        {!isEffectiveOffline &&
        collection.kind === 'playlist' &&
        collection.id &&
        onDeletePlaylist ? (
          <TouchableOpacity
            style={styles.deleteBtn}
            onPress={() => void onDeletePlaylist(collection.id!)}
          >
            <Text style={styles.deleteText}>Usuń</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.iconBtn} />
        )}
      </View>

      <FlatList
        data={collection.tracks}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            <View style={styles.heroWrap}>
              <View
                style={[
                  styles.coverBox,
                  collection.kind === 'artist' && styles.coverRound,
                  collection.kind === 'likes' && styles.coverLiked,
                ]}
              >
                {collection.kind === 'likes' ? (
                  <HeartIcon filled size={54} />
                ) : collection.kind === 'playlist' || collection.kind === 'catalog' ? (
                  <PlaylistCoverCollage
                    coverUrl={collection.coverUrl}
                    coverUrls={trackCoverUrls}
                    glyphSize={48}
                  />
                ) : cover ? (
                  <Image source={{ uri: cover }} style={styles.coverImg} />
                ) : (
                  <Text style={styles.coverGlyph}>♫</Text>
                )}
              </View>
              <Text style={styles.title}>{collection.title}</Text>
              <Text style={styles.subtitle}>
                {collection.subtitle}
                {downloadedCount > 0 ? ` · ${downloadedCount} offline` : ''}
              </Text>
            </View>

            {/* Action row: Shuffle, Download Playlist, Play */}
            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={styles.actionBtn}
                disabled={playableTracks.length === 0}
                onPress={() => {
                  if (!shuffle) {
                    toggleShuffle();
                  }
                  if (playableTracks.length > 0) {
                    const rand = Math.floor(Math.random() * playableTracks.length);
                    void playQueueSmart(playableTracks, rand);
                  }
                }}
              >
                <Text style={[styles.actionIcon, shuffle && { color: colors.accent }]}>⇄</Text>
                <Text style={styles.actionLabel}>Losowo</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.actionBtn}
                disabled={
                  collection.tracks.length === 0 ||
                  (isEffectiveOffline && !allDownloaded)
                }
                onPress={handleDownloadCollection}
              >
                <Text
                  style={[
                    styles.actionIcon,
                    allDownloaded && { color: colors.success },
                    activeCount > 0 && { color: colors.accent },
                  ]}
                >
                  {allDownloaded ? '✓' : '↓'}
                </Text>
                <Text
                  style={[
                    styles.actionLabel,
                    allDownloaded && { color: colors.success },
                  ]}
                >
                  {activeCount > 0
                    ? `${downloadedCount}/${collection.tracks.length}`
                    : allDownloaded
                      ? 'Pobrano'
                      : 'Pobierz'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.playCircle,
                  playableTracks.length === 0 && { opacity: 0.4 },
                ]}
                disabled={playableTracks.length === 0}
                onPress={() => void playQueueSmart(playableTracks, 0)}
              >
                <PlayIcon size={19} color={colors.bgBase} />
              </TouchableOpacity>
            </View>
          </View>
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>Brak utworów w tej kolekcji.</Text>
          </View>
        }
        renderItem={({ item, index }) => {
          const isCurrent = currentTrack?.id === item.id;
          const isDownloaded = Boolean(downloadedTracks[item.id]);
          const task = downloadQueue[item.id];
          const isUnavailable = isEffectiveOffline && !isDownloaded;
          const thumbUri = downloadedTracks[item.id]?.localCoverUri ?? item.coverUrl;

          return (
            <TouchableOpacity
              style={[styles.trackRow, isUnavailable && styles.trackRowDisabled]}
              disabled={isUnavailable}
              onPress={() => void playQueueSmart(collection.tracks, index)}
            >
              <View style={styles.trackThumb}>
                {thumbUri ? (
                  <Image source={{ uri: thumbUri }} style={styles.trackThumbImg} />
                ) : (
                  <Text style={styles.trackThumbGlyph}>♫</Text>
                )}
              </View>
              <View style={styles.trackMeta}>
                <Text
                  style={[styles.trackTitle, isCurrent && { color: colors.accent }]}
                  numberOfLines={1}
                >
                  {item.title}
                </Text>
                <Text style={styles.trackArtist} numberOfLines={1}>
                  {item.artist}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.dlBtn}
                disabled={isEffectiveOffline && !isDownloaded}
                onPress={() => handleTrackDownloadTap(item)}
              >
                {task && (task.status === 'queued' || task.status === 'downloading') ? (
                  <Text style={styles.dlProgressText}>
                    {task.status === 'queued' ? '…' : `${task.progress}%`}
                  </Text>
                ) : isDownloaded ? (
                  <Text style={styles.cachedMark}>✓</Text>
                ) : (
                  <Text style={styles.dlIcon}>↓</Text>
                )}
              </TouchableOpacity>

              {!isEffectiveOffline && onAddToPlaylist ? (
                <TouchableOpacity
                  style={styles.likeTap}
                  onPress={() => onAddToPlaylist(item)}
                >
                  <PlaylistAddIcon size={16} color={colors.textSecondary} />
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity
                style={styles.likeTap}
                disabled={isEffectiveOffline}
                onPress={() => void onToggleLike(item)}
              >
                <HeartIcon filled={Boolean(item.liked)} size={16} />
              </TouchableOpacity>
              <Text style={styles.duration}>{formatDurationMs(item.durationMs)}</Text>
            </TouchableOpacity>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bgBase },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  iconBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topIcon: { fontSize: 28, color: colors.textPrimary, lineHeight: 30 },
  deleteBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(229,100,90,0.4)',
  },
  deleteText: { fontSize: 12, color: colors.danger, fontWeight: '600' },
  listContent: { paddingHorizontal: 24, paddingBottom: 120 },
  headerBlock: { gap: 18, marginBottom: 12 },
  heroWrap: { alignItems: 'center', paddingTop: 6, gap: 12 },
  coverBox: {
    width: 176,
    height: 176,
    borderRadius: 16,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverRound: { borderRadius: 88 },
  coverLiked: {
    backgroundColor: colors.accentSurface,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  coverImg: { width: '100%', height: '100%' },
  coverGlyph: { fontSize: 52, color: colors.textSubtle },
  likedHeroHeart: { fontSize: 56, color: colors.accent },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 13,
    color: colors.textDim,
    textAlign: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    alignItems: 'center',
    paddingVertical: 4,
  },
  actionBtn: { alignItems: 'center', gap: 6, minWidth: 56 },
  actionIcon: { fontSize: 20, color: colors.textSecondary },
  actionLabel: { fontSize: 11, color: colors.textSecondary },
  playCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playIcon: { fontSize: 19, color: colors.bgBase, marginLeft: 2 },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  trackRowDisabled: { opacity: 0.38 },
  trackThumb: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trackThumbImg: { width: '100%', height: '100%' },
  trackThumbGlyph: { fontSize: 16, color: colors.textSubtle },
  trackNum: { width: 20, fontSize: 13, color: colors.textDim },
  trackMeta: { flex: 1 },
  trackTitle: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  trackArtist: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  dlBtn: { paddingHorizontal: 6, paddingVertical: 4 },
  dlIcon: { fontSize: 15, color: colors.textSecondary, fontWeight: '700' },
  dlProgressText: { fontSize: 11, color: colors.accent, fontWeight: '700' },
  cachedMark: { fontSize: 14, color: colors.success, fontWeight: '700' },
  likeTap: { padding: 4 },
  heartSmall: { fontSize: 16, color: colors.accent },
  duration: { fontSize: 13, color: colors.textDim, width: 38, textAlign: 'right' },
  emptyBox: { paddingVertical: 36, alignItems: 'center' },
  emptyText: { fontSize: 13, color: colors.textDim },
});
