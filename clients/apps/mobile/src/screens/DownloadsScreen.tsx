import React, { useMemo } from 'react';
import {
  FlatList,
  Image,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  formatBytes,
  formatDurationMs,
  type DownloadedPlaylistRecord,
  type Track,
} from '@sonus/shared';
import { PlayIcon } from '../components/PlaybackIcons';
import { playQueueSmart } from '../connect/connectManager';
import { useMobileOfflineStore, useMobilePlayerStore } from '../lib/sonus';
import { colors } from '../theme';

interface DownloadsScreenProps {
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenOfflinePlaylist: (playlist: DownloadedPlaylistRecord) => void;
}

export function DownloadsScreen({
  onBack,
  onOpenSettings,
  onOpenOfflinePlaylist,
}: DownloadsScreenProps): React.JSX.Element {
  const downloadedTracks = useMobileOfflineStore((s) => s.downloadedTracks);
  const downloadedPlaylists = useMobileOfflineStore((s) => s.downloadedPlaylists);
  const downloadQueue = useMobileOfflineStore((s) => s.downloadQueue);
  const storageUsage = useMobileOfflineStore((s) => s.storageUsage);
  const downloadTrack = useMobileOfflineStore((s) => s.downloadTrack);
  const cancelDownload = useMobileOfflineStore((s) => s.cancelDownload);
  const removeDownloadedTrack = useMobileOfflineStore((s) => s.removeDownloadedTrack);
  const removeDownloadedPlaylist = useMobileOfflineStore((s) => s.removeDownloadedPlaylist);

  const currentTrack = useMobilePlayerStore((s) => s.currentTrack);

  const trackRecords = useMemo(
    () =>
      Object.values(downloadedTracks).sort((a, b) =>
        b.downloadedAt.localeCompare(a.downloadedAt)
      ),
    [downloadedTracks]
  );

  const tracks = useMemo(() => trackRecords.map((r) => r.track), [trackRecords]);

  const savedPlaylists = useMemo(
    () =>
      Object.values(downloadedPlaylists).sort((a, b) =>
        b.downloadedAt.localeCompare(a.downloadedAt)
      ),
    [downloadedPlaylists]
  );

  const activeTasks = useMemo(() => Object.values(downloadQueue), [downloadQueue]);

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.iconBtn} onPress={onBack}>
          <Text style={styles.topIcon}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.topTitle}>Pobrane</Text>
        <TouchableOpacity style={styles.iconBtn} onPress={onOpenSettings}>
          <Text style={styles.gearIcon}>⚙</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={trackRecords}
        keyExtractor={(item) => item.track.id}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <View style={styles.headerWrap}>
            <View style={styles.summaryCard}>
              <View style={styles.summaryLeft}>
                <Text style={styles.summaryKicker}>BIBLIOTEKA OFFLINE</Text>
                <Text style={styles.summaryTitle}>
                  {tracks.length} {tracks.length === 1 ? 'utwór' : 'utworów'} ·{' '}
                  {formatBytes(storageUsage.totalBytes)}
                </Text>
                <Text style={styles.summarySub}>
                  {savedPlaylists.length} pobranych playlist · Gotowe bez internetu
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.playCircle, tracks.length === 0 && { opacity: 0.4 }]}
                disabled={tracks.length === 0}
                onPress={() => void playQueueSmart(tracks, 0)}
              >
                <PlayIcon size={17} color={colors.bgBase} />
              </TouchableOpacity>
            </View>

            {/* Active Download Queue */}
            {activeTasks.length > 0 ? (
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>
                  KOLEJKA POBIERANIA ({activeTasks.length})
                </Text>
                {activeTasks.map((task) => (
                  <View key={task.trackId} style={styles.queueCard}>
                    <View style={styles.flexOne}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {task.track.title}
                      </Text>
                      <Text style={styles.rowSub} numberOfLines={1}>
                        {task.track.artist} ·{' '}
                        {task.status === 'queued'
                          ? 'W kolejce…'
                          : task.status === 'downloading'
                            ? `Pobieranie ${task.progress}%`
                            : `Błąd: ${task.error ?? 'nieznany'}`}
                      </Text>
                      {task.status === 'downloading' ? (
                        <View style={styles.progressTrack}>
                          <View
                            style={[styles.progressFill, { width: `${task.progress}%` }]}
                          />
                        </View>
                      ) : null}
                    </View>
                    <View style={styles.queueBtns}>
                      {task.status === 'failed' ? (
                        <TouchableOpacity
                          style={styles.smallActionBtn}
                          onPress={() => void downloadTrack(task.track)}
                        >
                          <Text style={styles.retryText}>↻</Text>
                        </TouchableOpacity>
                      ) : null}
                      <TouchableOpacity
                        style={styles.smallActionBtn}
                        onPress={() => void cancelDownload(task.trackId)}
                      >
                        <Text style={styles.cancelText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            ) : null}

            {/* Downloaded Playlists */}
            {savedPlaylists.length > 0 ? (
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>POBRANE PLAYLISTY</Text>
                {savedPlaylists.map((pl) => {
                  const readyCount = pl.trackIds.filter((id) => Boolean(downloadedTracks[id])).length;
                  const localCover = pl.trackIds
                    .map((id) => downloadedTracks[id]?.localCoverUri)
                    .find(Boolean);
                  const coverUri = localCover ?? pl.coverUrl;

                  return (
                    <View key={pl.id} style={styles.playlistRow}>
                      <TouchableOpacity
                        style={styles.playlistMain}
                        onPress={() => onOpenOfflinePlaylist(pl)}
                      >
                        <View style={styles.thumb}>
                          {coverUri ? (
                            <Image source={{ uri: coverUri }} style={styles.fillImg} />
                          ) : (
                            <Text style={styles.smallGlyph}>♫</Text>
                          )}
                        </View>
                        <View style={styles.flexOne}>
                          <Text style={styles.rowTitle} numberOfLines={1}>
                            {pl.name}
                          </Text>
                          <Text style={styles.rowSub} numberOfLines={1}>
                            {readyCount}/{pl.trackIds.length} utworów gotowych offline
                          </Text>
                        </View>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.deleteIconBtn}
                        onPress={() => void removeDownloadedPlaylist(pl.id, true)}
                      >
                        <Text style={styles.deleteIconText}>🗑</Text>
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>
            ) : null}

            {trackRecords.length > 0 ? (
              <Text style={[styles.sectionLabel, { marginTop: 14 }]}>POBRANE UTWORY</Text>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>Brak pobranych utworów</Text>
            <Text style={styles.emptySub}>
              Dotknij ikony ↓ przy utworze lub „Pobierz” na playliście, aby słuchać muzyki bez
              dostępu do internetu.
            </Text>
          </View>
        }
        renderItem={({ item, index }) => {
          const isCurrent = currentTrack?.id === item.track.id;
          const coverUri = item.localCoverUri ?? item.track.coverUrl;
          return (
            <View style={styles.trackRow}>
              <TouchableOpacity
                style={styles.trackMain}
                onPress={() => void playQueueSmart(tracks, index)}
              >
                <View style={styles.thumb}>
                  {coverUri ? (
                    <Image source={{ uri: coverUri }} style={styles.fillImg} />
                  ) : (
                    <Text style={styles.smallGlyph}>♫</Text>
                  )}
                </View>
                <View style={styles.flexOne}>
                  <Text
                    style={[styles.rowTitle, isCurrent && { color: colors.accent }]}
                    numberOfLines={1}
                  >
                    {item.track.title}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {item.track.artist}
                    {item.fileSizeBytes > 0 ? ` · ${formatBytes(item.fileSizeBytes)}` : ''}
                  </Text>
                </View>
              </TouchableOpacity>
              <Text style={styles.duration}>{formatDurationMs(item.track.durationMs)}</Text>
              <TouchableOpacity
                style={styles.deleteIconBtn}
                onPress={() => void removeDownloadedTrack(item.track.id)}
              >
                <Text style={styles.deleteIconText}>✕</Text>
              </TouchableOpacity>
            </View>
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
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  iconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  topIcon: { fontSize: 28, color: colors.textPrimary, lineHeight: 30 },
  gearIcon: { fontSize: 20, color: colors.textPrimary },
  topTitle: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
  listContent: { paddingHorizontal: 22, paddingBottom: 110 },
  headerWrap: { gap: 14, marginBottom: 8 },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 18,
    borderRadius: 16,
    backgroundColor: colors.accentSurface,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  summaryLeft: { flex: 1 },
  summaryKicker: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.accentSoftText,
    letterSpacing: 0.6,
  },
  summaryTitle: { fontSize: 18, fontWeight: '700', color: colors.textPrimary, marginTop: 4 },
  summarySub: { fontSize: 12, color: colors.textSecondary, marginTop: 3 },
  playCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playIcon: { fontSize: 17, color: colors.bgBase, marginLeft: 2 },
  section: { gap: 8, marginTop: 4 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSubtle,
    letterSpacing: 0.6,
  },
  queueCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  queueBtns: { flexDirection: 'row', gap: 6 },
  smallActionBtn: { padding: 6 },
  retryText: { fontSize: 16, color: colors.accent, fontWeight: '700' },
  cancelText: { fontSize: 14, color: colors.textDim },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    marginTop: 6,
  },
  progressFill: { height: '100%', backgroundColor: colors.accent, borderRadius: 2 },
  playlistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  playlistMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  trackMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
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
  duration: { fontSize: 12, color: colors.textDim },
  deleteIconBtn: { padding: 6 },
  deleteIconText: { fontSize: 14, color: colors.textDim },
  emptyBox: { paddingVertical: 44, alignItems: 'center', gap: 8 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
  emptySub: {
    fontSize: 13,
    color: colors.textDim,
    textAlign: 'center',
    lineHeight: 19,
  },
});
