import React, { useState } from 'react';
import {
  FlatList,
  Image,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import TrackPlayer, { useProgress } from 'react-native-track-player';
import { formatDurationMs, formatProviderLabel, type Track } from '@sonus/shared';
import { useMobilePlayerStore } from '../lib/sonus';
import { colors } from '../theme';

interface PlayerScreenProps {
  onClose: () => void;
  onToggleLike: (track: Track) => Promise<void>;
}

export function PlayerScreen({ onClose, onToggleLike }: PlayerScreenProps): React.JSX.Element {
  const currentTrack = useMobilePlayerStore((s) => s.currentTrack);
  const playback = useMobilePlayerStore((s) => s.playback);
  const queue = useMobilePlayerStore((s) => s.queue);
  const currentIndex = useMobilePlayerStore((s) => s.currentIndex);
  const isPlaying = useMobilePlayerStore((s) => s.isPlaying);
  const isLoadingTrack = useMobilePlayerStore((s) => s.isLoadingTrack);
  const shuffle = useMobilePlayerStore((s) => s.shuffle);
  const repeatMode = useMobilePlayerStore((s) => s.repeatMode);
  const autoplayEnabled = useMobilePlayerStore((s) => s.autoplayEnabled);
  const isFetchingAutoplay = useMobilePlayerStore((s) => s.isFetchingAutoplay);
  const error = useMobilePlayerStore((s) => s.error);

  const togglePlayPause = useMobilePlayerStore((s) => s.togglePlayPause);
  const nextTrack = useMobilePlayerStore((s) => s.nextTrack);
  const previousTrack = useMobilePlayerStore((s) => s.previousTrack);
  const playIndex = useMobilePlayerStore((s) => s.playIndex);
  const toggleShuffle = useMobilePlayerStore((s) => s.toggleShuffle);
  const cycleRepeatMode = useMobilePlayerStore((s) => s.cycleRepeatMode);
  const toggleAutoplay = useMobilePlayerStore((s) => s.toggleAutoplay);

  const [showQueue, setShowQueue] = useState(false);
  const [barWidth, setBarWidth] = useState(1);

  const progress = useProgress(500);
  const positionMs = progress.position * 1000;
  const durationMs =
    progress.duration > 0 ? progress.duration * 1000 : (currentTrack?.durationMs ?? 0);
  const ratio = durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;

  const handleBarLayout = (e: LayoutChangeEvent) => {
    setBarWidth(Math.max(1, e.nativeEvent.layout.width));
  };

  const handleSeekPress = (locationX: number) => {
    if (!currentTrack || durationMs <= 0) {
      return;
    }
    const targetSec = Math.max(0, Math.min(1, locationX / barWidth)) * (durationMs / 1000);
    void TrackPlayer.seekTo(targetSec);
  };

  if (!currentTrack) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.topBar}>
          <TouchableOpacity style={styles.iconBtn} onPress={onClose}>
            <Text style={styles.topIcon}>⌄</Text>
          </TouchableOpacity>
          <View style={styles.topCenter}>
            <Text style={styles.topKicker}>ODTWARZACZ</Text>
            <Text style={styles.topSource}>Sonus</Text>
          </View>
          <View style={styles.iconBtn} />
        </View>
        <View style={styles.emptyWrap}>
          <View style={styles.artworkEmpty}>
            <Text style={styles.artworkGlyph}>♫</Text>
          </View>
          <Text style={styles.emptyTitle}>Nic nie jest odtwarzane</Text>
          <Text style={styles.emptySub}>Wybierz utwór z zakładki Start, Szukaj lub Biblioteka.</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.container}>
        {/* Top bar matching board 02 */}
        <View style={styles.topBar}>
          <TouchableOpacity style={styles.iconBtn} onPress={onClose}>
            <Text style={styles.topIcon}>⌄</Text>
          </TouchableOpacity>
          <View style={styles.topCenter}>
            <Text style={styles.topKicker}>GRA Z KOLEJKI</Text>
            <Text style={styles.topSource} numberOfLines={1}>
              {currentTrack.album || formatProviderLabel(currentTrack.sourceProvider)}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => setShowQueue((prev) => !prev)}
          >
            <Text style={[styles.topIcon, showQueue && { color: colors.accent }]}>☰</Text>
          </TouchableOpacity>
        </View>

        {showQueue ? (
          <View style={styles.queueWrap}>
            <View style={styles.queueHeaderRow}>
              <Text style={styles.queueHeading}>KOLEJKA ({queue.length})</Text>
              <TouchableOpacity
                style={autoplayEnabled ? styles.pillAccent : styles.pill}
                onPress={toggleAutoplay}
              >
                <Text style={autoplayEnabled ? styles.pillAccentText : styles.pillText}>
                  {isFetchingAutoplay
                    ? '✦ Dobieram…'
                    : autoplayEnabled
                      ? '✦ Autoplay: Wł.'
                      : '✦ Autoplay: Wył.'}
                </Text>
              </TouchableOpacity>
            </View>
            <FlatList
              data={queue}
              keyExtractor={(item, idx) => `${item.id}-${idx}`}
              renderItem={({ item, index }) => {
                const isCurrent = index === currentIndex;
                return (
                  <TouchableOpacity
                    style={[styles.queueRow, isCurrent && styles.queueRowActive]}
                    onPress={() => void playIndex(index, true)}
                  >
                    <View style={styles.queueThumb}>
                      {item.coverUrl ? (
                        <Image source={{ uri: item.coverUrl }} style={styles.queueThumbImg} />
                      ) : (
                        <Text style={styles.smallGlyph}>♫</Text>
                      )}
                    </View>
                    <View style={styles.queueMeta}>
                      <Text
                        style={[styles.queueTitle, isCurrent && { color: colors.accent }]}
                        numberOfLines={1}
                      >
                        {item.title}
                      </Text>
                      <Text style={styles.queueArtist} numberOfLines={1}>
                        {item.artist}
                      </Text>
                    </View>
                    <Text style={styles.queueDur}>{formatDurationMs(item.durationMs)}</Text>
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        ) : (
          <>
            {/* Centered 288x288 rounded artwork */}
            <View style={styles.artworkWrap}>
              <View style={styles.artworkCard}>
                {currentTrack.coverUrl ? (
                  <Image source={{ uri: currentTrack.coverUrl }} style={styles.artworkImg} />
                ) : (
                  <Text style={styles.artworkGlyph}>♫</Text>
                )}
              </View>
            </View>

            {/* Track title, artist, and coral heart */}
            <View style={styles.metaRow}>
              <View style={styles.metaTextWrap}>
                <Text style={styles.trackTitle} numberOfLines={1}>
                  {currentTrack.title}
                </Text>
                <Text style={styles.trackArtist} numberOfLines={1}>
                  {currentTrack.artist}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.iconBtn}
                onPress={() => void onToggleLike(currentTrack)}
              >
                <Text style={styles.heartIcon}>{currentTrack.liked ? '♥' : '♡'}</Text>
              </TouchableOpacity>
            </View>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            {/* Seek bar matching board 02 (#2A2933 track, #FF6A3D fill) */}
            <View style={styles.progressSection}>
              <TouchableOpacity
                activeOpacity={0.9}
                style={styles.progressTouch}
                onLayout={handleBarLayout}
                onPress={(e) => handleSeekPress(e.nativeEvent.locationX)}
              >
                <View style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${ratio * 100}%` }]} />
                </View>
              </TouchableOpacity>
              <View style={styles.timeRow}>
                <Text style={styles.timeText}>{formatDurationMs(positionMs)}</Text>
                <Text style={styles.timeText}>{formatDurationMs(durationMs)}</Text>
              </View>
            </View>

            {/* Playback controls: Shuffle, Prev, 64x64 #F2F0EA Play/Pause, Next, Repeat */}
            <View style={styles.controlsRow}>
              <TouchableOpacity style={styles.ctrlBtn} onPress={toggleShuffle}>
                <Text style={[styles.subCtrl, shuffle && { color: colors.accent }]}>⇄</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.ctrlBtn} onPress={() => void previousTrack()}>
                <Text style={styles.skipCtrl}>⏮</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.playCircle}
                disabled={isLoadingTrack}
                onPress={togglePlayPause}
              >
                <Text style={styles.playCircleIcon}>
                  {isLoadingTrack ? '…' : isPlaying ? '❚❚' : '▶'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.ctrlBtn} onPress={() => void nextTrack(true)}>
                <Text style={styles.skipCtrl}>⏭</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.ctrlBtn} onPress={cycleRepeatMode}>
                <Text style={[styles.subCtrl, repeatMode !== 'OFF' && { color: colors.accent }]}>
                  {repeatMode === 'ONE' ? '↻1' : '↻'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Bottom pills (matching board 02 pill styling + Autoplay toggle) */}
            <View style={styles.pillsRow}>
              <TouchableOpacity
                style={autoplayEnabled ? styles.pillAccent : styles.pill}
                onPress={toggleAutoplay}
              >
                <Text style={autoplayEnabled ? styles.pillAccentText : styles.pillText}>
                  {isFetchingAutoplay
                    ? '✦ Autoplay: AI…'
                    : autoplayEnabled
                      ? '✦ Autoplay: Wł.'
                      : '✦ Autoplay: Wył.'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.pill}
                onPress={() => setShowQueue(true)}
              >
                <Text style={styles.pillText}>Kolejka ({queue.length})</Text>
              </TouchableOpacity>
              <View style={styles.pill}>
                <Text style={styles.pillText}>
                  {playback?.mode === 'PRESIGNED_URL'
                    ? 'R2 Direct'
                    : playback?.mode === 'PROXY_STREAM'
                      ? 'Live Stream'
                      : formatProviderLabel(currentTrack.sourceProvider)}
                </Text>
              </View>
            </View>

            {/* Track info footer box */}
            <View style={styles.infoBox}>
              <Text style={styles.infoText} numberOfLines={2}>
                {formatProviderLabel(currentTrack.sourceProvider)}
                {currentTrack.album ? ` · ${currentTrack.album}` : ''}
                {currentTrack.cached ? ' · Zapisano w cache R2' : ' · Strumień online'}
              </Text>
            </View>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bgBase },
  container: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 14,
    paddingBottom: 20,
    backgroundColor: colors.bgBase,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  iconBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topIcon: {
    fontSize: 22,
    color: colors.textPrimary,
  },
  topCenter: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  topKicker: {
    fontSize: 11,
    color: colors.textDim,
    letterSpacing: 0.6,
  },
  topSource: {
    fontSize: 12,
    color: colors.textPrimary,
    fontWeight: '600',
    marginTop: 2,
  },
  artworkWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
  },
  artworkCard: {
    width: 280,
    height: 280,
    borderRadius: 20,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artworkImg: { width: '100%', height: '100%' },
  artworkGlyph: { fontSize: 64, color: colors.textSubtle },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  metaTextWrap: { flex: 1 },
  trackTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  trackArtist: {
    fontSize: 14,
    color: colors.textDim,
    marginTop: 4,
  },
  heartIcon: {
    fontSize: 24,
    color: colors.accent,
  },
  errorText: {
    color: colors.danger,
    fontSize: 12,
    marginTop: 6,
  },
  progressSection: { marginTop: 18 },
  progressTouch: { paddingVertical: 8 },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.bgControl,
    overflow: 'hidden',
  },
  progressFill: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  timeText: {
    fontSize: 11,
    color: colors.textDim,
  },
  controlsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  ctrlBtn: {
    padding: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subCtrl: { fontSize: 18, color: colors.textDim },
  skipCtrl: { fontSize: 24, color: colors.textPrimary },
  playCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playCircleIcon: {
    fontSize: 22,
    color: colors.bgBase,
    fontWeight: '700',
  },
  pillsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 10,
    marginTop: 20,
    flexWrap: 'wrap',
  },
  pill: {
    borderWidth: 1,
    borderColor: colors.borderPill,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  pillText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  pillAccent: {
    borderWidth: 1,
    borderColor: colors.accentBorder,
    backgroundColor: colors.accentSurface,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  pillAccentText: {
    fontSize: 12,
    color: colors.accentSoftText,
    fontWeight: '600',
  },
  infoBox: {
    marginTop: 18,
    paddingHorizontal: 16,
    paddingVertical: 13,
    backgroundColor: colors.bgSurface,
    borderRadius: 12,
  },
  infoText: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  queueWrap: { flex: 1, marginTop: 16 },
  queueHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  queueHeading: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSubtle,
    letterSpacing: 0.6,
  },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  queueRowActive: {
    backgroundColor: 'rgba(255, 106, 61, 0.08)',
    borderRadius: 10,
    paddingHorizontal: 8,
  },
  queueThumb: {
    width: 42,
    height: 42,
    borderRadius: 8,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueThumbImg: { width: '100%', height: '100%' },
  smallGlyph: { color: colors.textSubtle, fontSize: 16 },
  queueMeta: { flex: 1 },
  queueTitle: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  queueArtist: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  queueDur: { fontSize: 12, color: colors.textDim },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  artworkEmpty: {
    width: 180,
    height: 180,
    borderRadius: 20,
    backgroundColor: colors.bgElevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: colors.textPrimary },
  emptySub: {
    fontSize: 13,
    color: colors.textDim,
    textAlign: 'center',
    marginTop: 6,
  },
});
