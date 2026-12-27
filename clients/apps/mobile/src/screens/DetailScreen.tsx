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
import { formatDurationMs, type Track } from '@sonus/shared';
import { playQueueSmart, useMobileConnectStore } from '../connect/connectManager';
import { useMobilePlayerStore } from '../lib/sonus';
import { colors } from '../theme';

export interface MobileCollection {
  kind: 'playlist' | 'likes' | 'album' | 'artist' | 'catalog';
  id?: string;
  title: string;
  subtitle: string;
  coverUrl?: string | null;
  tracks: Track[];
}

interface DetailScreenProps {
  collection: MobileCollection;
  onBack: () => void;
  onToggleLike: (track: Track) => Promise<void>;
  onDeletePlaylist?: (playlistId: string) => Promise<void>;
}

export function DetailScreen({
  collection,
  onBack,
  onToggleLike,
  onDeletePlaylist,
}: DetailScreenProps): React.JSX.Element {
  const localCurrentTrack = useMobilePlayerStore((s) => s.currentTrack);
  const shuffle = useMobilePlayerStore((s) => s.shuffle);
  const toggleShuffle = useMobilePlayerStore((s) => s.toggleShuffle);
  const connectMode = useMobileConnectStore((s) => s.mode);
  const remoteTrack = useMobileConnectStore((s) => s.remoteState?.currentTrack ?? null);

  const currentTrack = connectMode === 'remote' ? remoteTrack : localCurrentTrack;

  const cover =
    collection.coverUrl ?? collection.tracks.find((t) => t.coverUrl)?.coverUrl ?? null;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.iconBtn} onPress={onBack}>
          <Text style={styles.topIcon}>‹</Text>
        </TouchableOpacity>
        {collection.kind === 'playlist' && collection.id && onDeletePlaylist ? (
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
                  <Text style={styles.likedHeroHeart}>♥</Text>
                ) : cover ? (
                  <Image source={{ uri: cover }} style={styles.coverImg} />
                ) : (
                  <Text style={styles.coverGlyph}>♫</Text>
                )}
              </View>
              <Text style={styles.title}>{collection.title}</Text>
              <Text style={styles.subtitle}>{collection.subtitle}</Text>
            </View>

            {/* Action row matching 07_Mobile_Widok_albumu */}
            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={styles.actionBtn}
                disabled={collection.tracks.length === 0}
                onPress={() => {
                  if (!shuffle) {
                    toggleShuffle();
                  }
                  if (collection.tracks.length > 0) {
                    const rand = Math.floor(Math.random() * collection.tracks.length);
                    void playQueueSmart(collection.tracks, rand);
                  }
                }}
              >
                <Text style={[styles.actionIcon, shuffle && { color: colors.accent }]}>⇄</Text>
                <Text style={styles.actionLabel}>Losowo</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.playCircle}
                disabled={collection.tracks.length === 0}
                onPress={() => void playQueueSmart(collection.tracks, 0)}
              >
                <Text style={styles.playIcon}>▶</Text>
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
          return (
            <TouchableOpacity
              style={styles.trackRow}
              onPress={() => void playQueueSmart(collection.tracks, index)}
            >
              <Text style={[styles.trackNum, isCurrent && { color: colors.accent }]}>
                {index + 1}
              </Text>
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
              {item.cached ? <Text style={styles.cachedMark}>↓</Text> : null}
              <TouchableOpacity
                style={styles.likeTap}
                onPress={() => void onToggleLike(item)}
              >
                <Text style={styles.heartSmall}>{item.liked ? '♥' : '♡'}</Text>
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
  actionBtn: { alignItems: 'center', gap: 6 },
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
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  trackNum: { width: 20, fontSize: 13, color: colors.textDim },
  trackMeta: { flex: 1 },
  trackTitle: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  trackArtist: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  cachedMark: { fontSize: 13, color: colors.success, fontWeight: '700' },
  likeTap: { padding: 4 },
  heartSmall: { fontSize: 16, color: colors.accent },
  duration: { fontSize: 13, color: colors.textDim, width: 38, textAlign: 'right' },
  emptyBox: { paddingVertical: 36, alignItems: 'center' },
  emptyText: { fontSize: 13, color: colors.textDim },
});
