import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import TrackPlayer, { useProgress } from 'react-native-track-player';
import {
  formatDurationMs,
  formatProviderLabel,
  type LyricsResponse,
  type SyncedLyricLine,
} from '@sonus/shared';
import { TvFocusable } from '../components/TvFocusable';
import { publishTvState, useTvConnectStore } from '../connect/tvConnectManager';
import { tvApiClient, useTvPlayerStore } from '../lib/sonus';
import { tvColors } from '../theme';

interface NowPlayingScreenProps {
  onBack: () => void;
  onLogout: () => void;
}

function findActiveLyricIndex(lines: SyncedLyricLine[], positionMs: number): number {
  if (lines.length === 0) {
    return -1;
  }
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].startTimeMs <= positionMs + 150) {
      idx = i;
    } else {
      break;
    }
  }
  return idx;
}

export function NowPlayingScreen({
  onBack,
  onLogout,
}: NowPlayingScreenProps): React.JSX.Element {
  const currentTrack = useTvPlayerStore((s) => s.currentTrack);
  const queue = useTvPlayerStore((s) => s.queue);
  const currentIndex = useTvPlayerStore((s) => s.currentIndex);
  const isPlaying = useTvPlayerStore((s) => s.isPlaying);
  const isLoadingTrack = useTvPlayerStore((s) => s.isLoadingTrack);
  const volume = useTvPlayerStore((s) => s.volume);
  const error = useTvPlayerStore((s) => s.error);

  const togglePlayPause = useTvPlayerStore((s) => s.togglePlayPause);
  const nextTrack = useTvPlayerStore((s) => s.nextTrack);
  const previousTrack = useTvPlayerStore((s) => s.previousTrack);
  const setVolume = useTvPlayerStore((s) => s.setVolume);

  const connectStatus = useTvConnectStore((s) => s.connectionStatus);
  const myDeviceName = useTvConnectStore((s) => s.myDeviceName);

  const progress = useProgress(400);
  const positionMs = Math.max(0, Math.round(progress.position * 1000));
  const durationMs =
    progress.duration > 0
      ? Math.round(progress.duration * 1000)
      : (currentTrack?.durationMs ?? 0);
  const ratio = durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;

  const [lyrics, setLyrics] = useState<LyricsResponse | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const lyricsScrollRef = useRef<ScrollView | null>(null);

  useEffect(() => {
    if (!currentTrack?.id) {
      setLyrics(null);
      return;
    }
    let active = true;
    setLoadingLyrics(true);
    setLyrics(null);
    void tvApiClient
      .getTrackLyrics(currentTrack.id)
      .then((res) => {
        if (active) setLyrics(res);
      })
      .catch(() => {
        if (active) setLyrics(null);
      })
      .finally(() => {
        if (active) setLoadingLyrics(false);
      });
    return () => {
      active = false;
    };
  }, [currentTrack?.id]);

  const syncedLines = lyrics?.syncedLyrics ?? [];
  const activeLyricIdx =
    lyrics?.hasTimestamps && syncedLines.length > 0
      ? findActiveLyricIndex(syncedLines, positionMs)
      : -1;

  useEffect(() => {
    if (activeLyricIdx >= 0 && lyricsScrollRef.current) {
      lyricsScrollRef.current.scrollTo({
        y: Math.max(0, activeLyricIdx * 48 - 110),
        animated: true,
      });
    }
  }, [activeLyricIdx]);

  const handleSeekDelta = async (deltaMs: number) => {
    if (durationMs <= 0) {
      return;
    }
    const targetMs = Math.max(0, Math.min(durationMs, positionMs + deltaMs));
    await TrackPlayer.seekTo(targetMs / 1000).catch(() => {});
    publishTvState(targetMs);
  };

  const handleAdjustVolume = async (delta: number) => {
    const next = Math.max(0, Math.min(1, Math.round((volume + delta) * 10) / 10));
    setVolume(next);
    await TrackPlayer.setVolume(next).catch(() => {});
    publishTvState();
  };

  const upNext = queue.slice(Math.max(0, currentIndex + 1), Math.max(0, currentIndex + 1) + 6);

  return (
    <View style={styles.root}>
      {/* Ambient blurred cover-art backdrop */}
      {currentTrack?.coverUrl ? (
        <Image
          source={{ uri: currentTrack.coverUrl }}
          style={styles.backdropImg}
          blurRadius={55}
        />
      ) : null}
      <View style={styles.backdropScrim} />

      {/* Top Bar */}
      <View style={styles.topBar}>
        <TvFocusable style={styles.topBtn} onPress={onBack}>
          <Text style={styles.topBtnText}>← Biblioteka</Text>
        </TvFocusable>

        <View style={styles.connectBadge}>
          <View
            style={[
              styles.liveDot,
              {
                backgroundColor:
                  connectStatus === 'connected' ? tvColors.online : tvColors.textMuted,
              },
            ]}
          />
          <Text style={styles.connectBadgeText}>
            {myDeviceName}
            {currentTrack ? ` · ${formatProviderLabel(currentTrack.sourceProvider)}` : ''}
          </Text>
        </View>

        <TvFocusable style={styles.topBtn} onPress={onLogout}>
          <Text style={[styles.topBtnText, { color: tvColors.danger }]}>Wyloguj</Text>
        </TvFocusable>
      </View>

      {/* Main Split Area: Cover + Metadata | Synced LRC Lyrics */}
      <View style={styles.centerRow}>
        <View style={styles.coverCol}>
          <View style={styles.coverFrame}>
            {currentTrack?.coverUrl ? (
              <Image source={{ uri: currentTrack.coverUrl }} style={styles.coverImg} />
            ) : (
              <View style={styles.coverFallback}>
                <Text style={styles.coverFallbackGlyph}>♫</Text>
              </View>
            )}
          </View>

          <Text style={styles.trackTitle} numberOfLines={2}>
            {currentTrack ? currentTrack.title : 'Oczekiwanie na utwór…'}
          </Text>
          <Text style={styles.trackArtist} numberOfLines={1}>
            {currentTrack ? currentTrack.artist : 'Wybierz utwór z telefonu, komputera lub biblioteki'}
          </Text>
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
        </View>

        <View style={styles.lyricsCol}>
          <Text style={styles.lyricsHeading}>
            {lyrics?.found ? 'TEKST PIOSENKI' : 'NASTĘPNE W KOLEJCE'}
          </Text>

          {loadingLyrics ? (
            <View style={styles.lyricsCenter}>
              <ActivityIndicator size="large" color={tvColors.accent} />
            </View>
          ) : lyrics?.hasTimestamps && syncedLines.length > 0 ? (
            <ScrollView
              ref={lyricsScrollRef}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.lyricsScroll}
            >
              {syncedLines.map((line, i) => {
                const isActive = i === activeLyricIdx;
                const isPast = activeLyricIdx >= 0 && i < activeLyricIdx;
                return (
                  <Text
                    key={`${line.startTimeMs}-${i}`}
                    style={[
                      styles.lyricLine,
                      isActive && styles.lyricLineActive,
                      isPast && styles.lyricLinePast,
                    ]}
                  >
                    {line.text || '♪'}
                  </Text>
                );
              })}
            </ScrollView>
          ) : lyrics?.plainLyrics ? (
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.lyricsScroll}
            >
              <Text style={styles.plainLyrics}>{lyrics.plainLyrics}</Text>
            </ScrollView>
          ) : upNext.length > 0 ? (
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.queueList}
            >
              {upNext.map((t, idx) => (
                <View key={`${t.id}-${idx}`} style={styles.queueRow}>
                  <Text style={styles.queueIdx}>{idx + 1}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.queueTitle} numberOfLines={1}>
                      {t.title}
                    </Text>
                    <Text style={styles.queueArtist} numberOfLines={1}>
                      {t.artist}
                    </Text>
                  </View>
                  <Text style={styles.queueDur}>{formatDurationMs(t.durationMs)}</Text>
                </View>
              ))}
            </ScrollView>
          ) : (
            <View style={styles.lyricsCenter}>
              <Text style={styles.noLyricsText}>Brak tekstu dla tego utworu</Text>
            </View>
          )}
        </View>
      </View>

      {/* Bottom Progress & Minimal D-Pad Transport Controls */}
      <View style={styles.bottomControls}>
        <View style={styles.progressRow}>
          <Text style={styles.timeText}>{formatDurationMs(positionMs)}</Text>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${ratio * 100}%` }]} />
          </View>
          <Text style={styles.timeText}>{formatDurationMs(durationMs)}</Text>
        </View>

        <View style={styles.transportRow}>
          <View style={styles.transportGroup}>
            <TvFocusable style={styles.ctrlBtn} onPress={() => void handleSeekDelta(-15_000)}>
              <Text style={styles.ctrlBtnText}>-15s</Text>
            </TvFocusable>

            <TvFocusable style={styles.ctrlBtn} onPress={() => void previousTrack()}>
              <Text style={styles.ctrlBtnText}>⏮</Text>
            </TvFocusable>

            <TvFocusable
              hasTVPreferredFocus
              style={styles.playBtn}
              onPress={togglePlayPause}
            >
              {isLoadingTrack ? (
                <ActivityIndicator size="small" color={tvColors.bgBase} />
              ) : (
                <Text style={styles.playBtnText}>{isPlaying ? '❚❚' : '▶'}</Text>
              )}
            </TvFocusable>

            <TvFocusable style={styles.ctrlBtn} onPress={() => void nextTrack(true)}>
              <Text style={styles.ctrlBtnText}>⏭</Text>
            </TvFocusable>

            <TvFocusable style={styles.ctrlBtn} onPress={() => void handleSeekDelta(15_000)}>
              <Text style={styles.ctrlBtnText}>+15s</Text>
            </TvFocusable>
          </View>

          <View style={styles.volumeGroup}>
            <TvFocusable style={styles.volBtn} onPress={() => void handleAdjustVolume(-0.1)}>
              <Text style={styles.ctrlBtnText}>Vol −</Text>
            </TvFocusable>
            <Text style={styles.volPct}>{Math.round(volume * 100)}%</Text>
            <TvFocusable style={styles.volBtn} onPress={() => void handleAdjustVolume(0.1)}>
              <Text style={styles.ctrlBtnText}>Vol +</Text>
            </TvFocusable>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: tvColors.bgBase,
    paddingHorizontal: 54,
    paddingVertical: 30,
    justifyContent: 'space-between',
  },
  backdropImg: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.42,
    transform: [{ scale: 1.15 }],
  },
  backdropScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(12, 11, 18, 0.72)',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topBtn: {
    backgroundColor: 'rgba(28, 26, 40, 0.86)',
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 999,
  },
  topBtnText: {
    fontSize: 16,
    fontWeight: '700',
    color: tvColors.textPrimary,
  },
  connectBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(24, 23, 34, 0.85)',
    paddingVertical: 8,
    paddingHorizontal: 18,
    borderRadius: 999,
  },
  liveDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  connectBadgeText: {
    fontSize: 14,
    fontWeight: '600',
    color: tvColors.textSecondary,
  },
  centerRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 54,
    marginVertical: 20,
  },
  coverCol: {
    width: 360,
    alignItems: 'flex-start',
  },
  coverFrame: {
    width: 300,
    height: 300,
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: tvColors.bgSurface,
    marginBottom: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 18 },
    shadowOpacity: 0.65,
    shadowRadius: 28,
    elevation: 16,
  },
  coverImg: {
    width: '100%',
    height: '100%',
  },
  coverFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#242235',
  },
  coverFallbackGlyph: {
    fontSize: 84,
    color: tvColors.accent,
  },
  trackTitle: {
    fontSize: 30,
    fontWeight: '800',
    color: tvColors.textPrimary,
    lineHeight: 36,
  },
  trackArtist: {
    fontSize: 20,
    color: tvColors.textSecondary,
    marginTop: 6,
  },
  errorText: {
    fontSize: 14,
    color: tvColors.danger,
    marginTop: 8,
  },
  lyricsCol: {
    flex: 1,
    height: '100%',
    backgroundColor: 'rgba(18, 17, 26, 0.56)',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 32,
    paddingVertical: 24,
  },
  lyricsHeading: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 2,
    color: tvColors.accent,
    marginBottom: 14,
  },
  lyricsCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lyricsScroll: {
    paddingVertical: 24,
    gap: 14,
  },
  lyricLine: {
    fontSize: 24,
    lineHeight: 34,
    fontWeight: '600',
    color: 'rgba(247, 246, 250, 0.36)',
  },
  lyricLineActive: {
    fontSize: 30,
    lineHeight: 40,
    fontWeight: '800',
    color: tvColors.textPrimary,
  },
  lyricLinePast: {
    color: 'rgba(247, 246, 250, 0.52)',
  },
  plainLyrics: {
    fontSize: 21,
    lineHeight: 32,
    color: tvColors.textSecondary,
  },
  noLyricsText: {
    fontSize: 18,
    color: tvColors.textMuted,
  },
  queueList: {
    gap: 12,
    paddingVertical: 6,
  },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  queueIdx: {
    width: 24,
    fontSize: 15,
    fontWeight: '700',
    color: tvColors.textMuted,
  },
  queueTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: tvColors.textPrimary,
  },
  queueArtist: {
    fontSize: 14,
    color: tvColors.textSecondary,
  },
  queueDur: {
    fontSize: 14,
    color: tvColors.textMuted,
  },
  bottomControls: {
    gap: 16,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  timeText: {
    width: 60,
    fontSize: 16,
    fontWeight: '600',
    color: tvColors.textSecondary,
    textAlign: 'center',
  },
  progressTrack: {
    flex: 1,
    height: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: tvColors.accent,
  },
  transportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  transportGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  ctrlBtn: {
    backgroundColor: 'rgba(31, 30, 44, 0.92)',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 999,
    minWidth: 64,
    alignItems: 'center',
  },
  ctrlBtnText: {
    fontSize: 17,
    fontWeight: '700',
    color: tvColors.textPrimary,
  },
  playBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: tvColors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnText: {
    fontSize: 24,
    fontWeight: '800',
    color: tvColors.bgBase,
  },
  volumeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  volBtn: {
    backgroundColor: 'rgba(31, 30, 44, 0.92)',
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 999,
  },
  volPct: {
    width: 54,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    color: tvColors.textPrimary,
  },
});
