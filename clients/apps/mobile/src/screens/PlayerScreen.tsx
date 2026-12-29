import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import TrackPlayer, { useProgress } from 'react-native-track-player';
import {
  findActiveLyricIndex,
  formatDurationMs,
  formatProviderLabel,
  type LyricsResponse,
  type Track,
} from '@sonus/shared';
import {
  handoffBackToPhone,
  sendRemoteCommand,
  useMobileConnectStore,
} from '../connect/connectManager';
import {
  mobileApiClient,
  useMobileOfflineStore,
  useMobilePlayerStore,
} from '../lib/sonus';
import { colors } from '../theme';
import { HeartIcon } from '../components/HeartIcon';
import { MonitorSpeakerIcon } from '../components/MonitorSpeakerIcon';
import {
  ChevronDownIcon,
  MicIcon,
  PauseIcon,
  PlayIcon,
  PlaylistAddIcon,
} from '../components/PlaybackIcons';

interface PlayerScreenProps {
  onClose: () => void;
  onOpenDevices: () => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist?: (track: Track) => void;
  onOpenArtist?: (browseId: string) => void;
}

export function PlayerScreen({
  onClose,
  onOpenDevices,
  onToggleLike,
  onAddToPlaylist,
  onOpenArtist,
}: PlayerScreenProps): React.JSX.Element {
  const localCurrentTrack = useMobilePlayerStore((s) => s.currentTrack);
  const playback = useMobilePlayerStore((s) => s.playback);
  const localQueue = useMobilePlayerStore((s) => s.queue);
  const localCurrentIndex = useMobilePlayerStore((s) => s.currentIndex);
  const localIsPlaying = useMobilePlayerStore((s) => s.isPlaying);
  const isLoadingTrack = useMobilePlayerStore((s) => s.isLoadingTrack);
  const localShuffle = useMobilePlayerStore((s) => s.shuffle);
  const localRepeatMode = useMobilePlayerStore((s) => s.repeatMode);
  const localAutoplayEnabled = useMobilePlayerStore((s) => s.autoplayEnabled);
  const autoplayStartIndex = useMobilePlayerStore((s) => s.autoplayStartIndex);
  const isFetchingAutoplay = useMobilePlayerStore((s) => s.isFetchingAutoplay);
  const error = useMobilePlayerStore((s) => s.error);

  const togglePlayPause = useMobilePlayerStore((s) => s.togglePlayPause);
  const nextTrack = useMobilePlayerStore((s) => s.nextTrack);
  const previousTrack = useMobilePlayerStore((s) => s.previousTrack);
  const playIndex = useMobilePlayerStore((s) => s.playIndex);
  const toggleShuffle = useMobilePlayerStore((s) => s.toggleShuffle);
  const cycleRepeatMode = useMobilePlayerStore((s) => s.cycleRepeatMode);
  const toggleAutoplay = useMobilePlayerStore((s) => s.toggleAutoplay);

  const activeDeviceId = useMobileConnectStore((s) => s.activeDeviceId);
  const selfDeviceId = useMobileConnectStore((s) => s.selfDeviceId);
  const activeCastDevice = useMobileConnectStore((s) => s.activeCastDevice);
  const sonusDevices = useMobileConnectStore((s) => s.sonusDevices);
  const remoteState = useMobileConnectStore((s) => s.remotePlaybackState);

  const isOnline = useMobileOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useMobileOfflineStore((s) => s.manualOfflineMode);
  const downloadedTracks = useMobileOfflineStore((s) => s.downloadedTracks);
  const downloadQueue = useMobileOfflineStore((s) => s.downloadQueue);
  const downloadTrack = useMobileOfflineStore((s) => s.downloadTrack);
  const cancelDownload = useMobileOfflineStore((s) => s.cancelDownload);
  const removeDownloadedTrack = useMobileOfflineStore((s) => s.removeDownloadedTrack);
  const resolvedAudioUrl = useMobilePlayerStore((s) => s.resolvedAudioUrl);

  const isEffectiveOffline = !isOnline || manualOfflineMode;
  const isRemote = Boolean(
    activeCastDevice || (activeDeviceId && selfDeviceId && activeDeviceId !== selfDeviceId)
  );
  const activeRemoteDevice = activeCastDevice
    ?? sonusDevices.find((d) => d.deviceId === activeDeviceId)
    ?? null;
  const receiverName = activeRemoteDevice?.deviceName ?? null;

  const [activePanel, setActivePanel] = useState<'cover' | 'lyrics' | 'queue'>('cover');
  const [lyrics, setLyrics] = useState<LyricsResponse | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const lyricsScrollRef = useRef<ScrollView | null>(null);
  const [barWidth, setBarWidth] = useState(1);
  const [volBarWidth, setVolBarWidth] = useState(1);

  const progress = useProgress(500);

  // Unified view values: remote desktop state in pilot mode, local TrackPlayer otherwise
  const currentTrack = isRemote ? (remoteState?.currentTrack ?? null) : localCurrentTrack;
  const queue = isRemote ? (remoteState?.queue ?? []) : localQueue;
  const currentIndex = isRemote ? (remoteState?.currentIndex ?? -1) : localCurrentIndex;
  const isPlaying = isRemote ? Boolean(remoteState?.isPlaying) : localIsPlaying;
  const shuffle = isRemote ? Boolean(remoteState?.shuffle) : localShuffle;
  const repeatMode = isRemote ? (remoteState?.repeatMode ?? 'OFF') : localRepeatMode;
  const autoplayEnabled = isRemote
    ? (remoteState?.autoplayEnabled ?? true)
    : localAutoplayEnabled;
  const remoteVolume = remoteState?.volume ?? 0.85;

  const positionMs = isRemote ? (remoteState?.positionMs ?? 0) : progress.position * 1000;
  const durationMs = isRemote
    ? (remoteState?.durationMs || currentTrack?.durationMs || 0)
    : progress.duration > 0
      ? progress.duration * 1000
      : (currentTrack?.durationMs ?? 0);
  const ratio = durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;

  useEffect(() => {
    if (activePanel !== 'lyrics' || !currentTrack?.id || isEffectiveOffline) {
      return;
    }
    let active = true;
    setLoadingLyrics(true);
    void mobileApiClient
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
  }, [activePanel, currentTrack?.id, isEffectiveOffline]);

  const syncedLines = lyrics?.syncedLyrics ?? [];
  const activeLyricIdx =
    activePanel === 'lyrics' && lyrics?.hasTimestamps && syncedLines.length > 0
      ? findActiveLyricIndex(syncedLines, positionMs)
      : -1;

  useEffect(() => {
    if (activePanel === 'lyrics' && activeLyricIdx >= 0 && lyricsScrollRef.current) {
      lyricsScrollRef.current.scrollTo({
        y: Math.max(0, activeLyricIdx * 42 - 100),
        animated: true,
      });
    }
  }, [activePanel, activeLyricIdx]);

  const handleBarLayout = (e: LayoutChangeEvent) => {
    setBarWidth(Math.max(1, e.nativeEvent.layout.width));
  };

  const handleVolBarLayout = (e: LayoutChangeEvent) => {
    setVolBarWidth(Math.max(1, e.nativeEvent.layout.width));
  };

  const handleSeekPress = (locationX: number) => {
    if (!currentTrack || durationMs <= 0) {
      return;
    }
    const clampedRatio = Math.max(0, Math.min(1, locationX / barWidth));
    const targetMs = Math.round(clampedRatio * durationMs);
    if (isRemote) {
      sendRemoteCommand('SEEK', { positionMs: targetMs });
    } else {
      void TrackPlayer.seekTo(targetMs / 1000);
    }
  };

  const handleVolumePress = (locationX: number) => {
    const nextVol = Math.max(0, Math.min(1, locationX / volBarWidth));
    sendRemoteCommand('SET_VOLUME', { volume: Math.round(nextVol * 100) / 100 });
  };

  const handlePlayPausePress = () => {
    if (isRemote) {
      sendRemoteCommand(isPlaying ? 'PAUSE' : 'RESUME');
      return;
    }
    togglePlayPause();
  };

  const handlePrevPress = () => {
    if (isRemote) {
      sendRemoteCommand('PREV');
      return;
    }
    void previousTrack();
  };

  const handleNextPress = () => {
    if (isRemote) {
      sendRemoteCommand('NEXT');
      return;
    }
    void nextTrack(true);
  };

  const handleSelectQueueItem = (item: Track, index: number) => {
    if (isRemote) {
      sendRemoteCommand('PLAY_TRACK', { trackId: item.id, positionMs: 0, track: item });
      return;
    }
    void playIndex(index, true);
  };

  const remoteBanner = isRemote ? (
    <View style={styles.remoteBanner}>
      <View style={styles.remoteBannerTop}>
        <View style={styles.remoteDot} />
        <Text style={styles.remoteBannerTitle} numberOfLines={1}>
          {`Odtwarzanie na: ${receiverName || 'Urządzenie'}`}
        </Text>
      </View>
      <TouchableOpacity
        style={styles.handoffBackBtn}
        onPress={() => void handoffBackToPhone()}
      >
        <Text style={styles.handoffBackText}>Przełącz z powrotem na ten telefon</Text>
      </TouchableOpacity>
    </View>
  ) : null;

  if (!currentTrack) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.container}>
          <View style={styles.topBar}>
            <TouchableOpacity style={styles.iconBtn} onPress={onClose}>
              <ChevronDownIcon size={22} color={colors.textPrimary} />
            </TouchableOpacity>
            <View style={styles.topCenter}>
              <Text style={styles.topKicker}>
                {isRemote ? 'TRYB PILOTA' : 'ODTWARZACZ'}
              </Text>
              <Text style={styles.topSource}>
                {isRemote ? (receiverName || 'Sonus Desktop') : 'Sonus'}
              </Text>
            </View>
            <TouchableOpacity style={styles.iconBtn} onPress={onOpenDevices}>
              <MonitorSpeakerIcon
                size={20}
                color={isRemote ? colors.accent : colors.textPrimary}
              />
            </TouchableOpacity>
          </View>

          {remoteBanner}

          <View style={styles.emptyWrap}>
            <View style={styles.artworkEmpty}>
              <Text style={styles.artworkGlyph}>♫</Text>
            </View>
            <Text style={styles.emptyTitle}>Nic nie jest odtwarzane</Text>
            <Text style={styles.emptySub}>
              {isRemote
                ? `Wybierz dowolny utwór w aplikacji — odtworzy się na ${receiverName || 'komputerze'}.`
                : 'Wybierz utwór z zakładki Start, Szukaj lub Biblioteka.'}
            </Text>
            <TouchableOpacity style={styles.pillAccent} onPress={onOpenDevices}>
              <Text style={styles.pillAccentText}>
                {isRemote
                  ? `Połączono z: ${receiverName || 'Komputer'}`
                  : 'Urządzenia w pobliżu (Sonus Connect)'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const currentDownloaded = currentTrack ? Boolean(downloadedTracks[currentTrack.id]) : false;
  const currentDownloadTask = currentTrack ? downloadQueue[currentTrack.id] : undefined;
  const currentArtworkUri = currentTrack
    ? (downloadedTracks[currentTrack.id]?.localCoverUri ?? currentTrack.coverUrl)
    : null;
  const isPlayingLocalFile = Boolean(!isRemote && resolvedAudioUrl?.startsWith('file://'));

  const handleToggleDownloadCurrent = () => {
    if (!currentTrack) {
      return;
    }
    if (currentDownloaded) {
      void removeDownloadedTrack(currentTrack.id);
      return;
    }
    if (
      currentDownloadTask &&
      (currentDownloadTask.status === 'queued' || currentDownloadTask.status === 'downloading')
    ) {
      void cancelDownload(currentTrack.id);
      return;
    }
    void downloadTrack(currentTrack);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.container}>
        {/* Top bar */}
        <View style={styles.topBar}>
          <TouchableOpacity style={styles.iconBtn} onPress={onClose}>
            <ChevronDownIcon size={22} color={colors.textPrimary} />
          </TouchableOpacity>
          <View style={styles.topCenter}>
            <Text style={styles.topKicker}>
              {isRemote
                ? 'TRYB PILOTA · SONUS CONNECT'
                : isPlayingLocalFile
                  ? 'GRA Z PAMIĘCI · OFFLINE'
                  : 'GRA Z KOLEJKI'}
            </Text>
            <Text style={styles.topSource} numberOfLines={1}>
              {isRemote
                ? receiverName || 'Sonus Desktop'
                : currentTrack.album || formatProviderLabel(currentTrack.sourceProvider)}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={() =>
                setActivePanel((prev) => (prev === 'lyrics' ? 'cover' : 'lyrics'))
              }
            >
              <MicIcon
                size={19}
                color={activePanel === 'lyrics' ? colors.accent : colors.textPrimary}
              />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={() =>
                setActivePanel((prev) => (prev === 'queue' ? 'cover' : 'queue'))
              }
            >
              <Text style={[styles.topIcon, activePanel === 'queue' && { color: colors.accent }]}>
                ☰
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {remoteBanner}

        {activePanel === 'lyrics' ? (
          <View style={styles.queueWrap}>
            <Text style={styles.queueHeading}>TEKST PIOSENKI</Text>
            {isEffectiveOffline ? (
              <Text style={styles.lyricsHint}>
                Teksty piosenek wymagają połączenia z internetem.
              </Text>
            ) : loadingLyrics ? (
              <ActivityIndicator color={colors.accent} style={{ marginTop: 28 }} />
            ) : !lyrics || !lyrics.found ? (
              <Text style={styles.lyricsHint}>
                Brak dostępnego tekstu dla tego utworu.
              </Text>
            ) : lyrics.hasTimestamps && syncedLines.length > 0 ? (
              <ScrollView
                ref={lyricsScrollRef}
                contentContainerStyle={{ paddingVertical: 14, gap: 10 }}
              >
                {syncedLines.map((line, idx) => {
                  const isCurrentLine = idx === activeLyricIdx;
                  return (
                    <TouchableOpacity
                      key={`${line.startTimeMs}-${idx}`}
                      style={[
                        styles.lyricLineBtn,
                        isCurrentLine && styles.lyricLineActiveBox,
                      ]}
                      onPress={() => {
                        if (isRemote) {
                          sendRemoteCommand('SEEK', { positionMs: line.startTimeMs });
                        } else {
                          void TrackPlayer.seekTo(line.startTimeMs / 1000);
                        }
                      }}
                    >
                      <Text
                        style={[
                          styles.lyricLineText,
                          isCurrentLine && styles.lyricLineTextActive,
                        ]}
                      >
                        {line.text}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
                {lyrics.source ? (
                  <Text style={styles.lyricsSource}>{lyrics.source}</Text>
                ) : null}
              </ScrollView>
            ) : (
              <ScrollView contentContainerStyle={{ paddingVertical: 12 }}>
                <Text style={styles.lyricsPlain}>{lyrics.plainLyrics}</Text>
                {lyrics.source ? (
                  <Text style={styles.lyricsSource}>{lyrics.source}</Text>
                ) : null}
              </ScrollView>
            )}
          </View>
        ) : activePanel === 'queue' ? (
          <View style={styles.queueWrap}>
            <View style={styles.queueHeaderRow}>
              <Text style={styles.queueHeading}>KOLEJKA ({queue.length})</Text>
              {!isRemote ? (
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
              ) : null}
            </View>
            <FlatList
              data={queue}
              keyExtractor={(item, idx) => `${item.id}-${idx}`}
              renderItem={({ item, index }) => {
                const isCurrent =
                  index === currentIndex || item.id === currentTrack.id;
                return (
                  <View>
                    {!isRemote &&
                    autoplayStartIndex !== null &&
                    index === autoplayStartIndex ? (
                      <Text
                        style={[
                          styles.queueHeading,
                          { color: colors.accentSoftText, marginTop: 12, marginBottom: 4 },
                        ]}
                      >
                        ✦ POLECANE PO KOŃCU PLAYLISTY
                      </Text>
                    ) : null}
                    <TouchableOpacity
                      style={[styles.queueRow, isCurrent && styles.queueRowActive]}
                      onPress={() => handleSelectQueueItem(item, index)}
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
                  </View>
                );
              }}
            />
          </View>
        ) : (
          <>
            {/* Centered artwork */}
            <View style={styles.artworkWrap}>
              <View style={[styles.artworkCard, isRemote && styles.artworkCardCompact]}>
                {currentArtworkUri ? (
                  <Image source={{ uri: currentArtworkUri }} style={styles.artworkImg} />
                ) : (
                  <Text style={styles.artworkGlyph}>♫</Text>
                )}
              </View>
            </View>

            {/* Track title, artist, download button, and coral heart */}
            <View style={styles.metaRow}>
              <View style={styles.metaTextWrap}>
                <Text style={styles.trackTitle} numberOfLines={1}>
                  {currentTrack.title}
                </Text>
                <TouchableOpacity
                  disabled={!currentTrack.artistBrowseId || !onOpenArtist}
                  onPress={() => {
                    if (currentTrack.artistBrowseId && onOpenArtist) {
                      onOpenArtist(currentTrack.artistBrowseId);
                    }
                  }}
                >
                  <Text
                    style={[
                      styles.trackArtist,
                      currentTrack.artistBrowseId && onOpenArtist
                        ? { color: colors.accentSoftText }
                        : undefined,
                    ]}
                    numberOfLines={1}
                  >
                    {currentTrack.artist}
                  </Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={styles.iconBtn}
                disabled={isEffectiveOffline && !currentDownloaded}
                onPress={handleToggleDownloadCurrent}
              >
                {currentDownloadTask &&
                (currentDownloadTask.status === 'queued' ||
                  currentDownloadTask.status === 'downloading') ? (
                  <Text style={{ fontSize: 12, color: colors.accent, fontWeight: '700' }}>
                    {currentDownloadTask.status === 'queued'
                      ? '…'
                      : `${currentDownloadTask.progress}%`}
                  </Text>
                ) : currentDownloaded ? (
                  <Text style={{ fontSize: 18, color: colors.success, fontWeight: '700' }}>
                    ✓
                  </Text>
                ) : (
                  <Text style={{ fontSize: 18, color: colors.textSecondary, fontWeight: '700' }}>
                    ↓
                  </Text>
                )}
              </TouchableOpacity>
              {!isEffectiveOffline && onAddToPlaylist ? (
                <TouchableOpacity
                  style={styles.iconBtn}
                  onPress={() => onAddToPlaylist(currentTrack)}
                >
                  <PlaylistAddIcon size={19} color={colors.textSecondary} />
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                style={styles.iconBtn}
                disabled={isEffectiveOffline}
                onPress={() => void onToggleLike(currentTrack)}
              >
                <HeartIcon filled={Boolean(currentTrack.liked)} size={23} />
              </TouchableOpacity>
            </View>

            {error && !isRemote ? <Text style={styles.errorText}>{error}</Text> : null}

            {/* Seek bar (sends SEEK WS command in remote mode) */}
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

            {/* Playback controls */}
            <View style={styles.controlsRow}>
              <TouchableOpacity
                style={styles.ctrlBtn}
                disabled={isRemote}
                onPress={toggleShuffle}
              >
                <Text
                  style={[
                    styles.subCtrl,
                    shuffle && { color: colors.accent },
                    isRemote && { opacity: 0.4 },
                  ]}
                >
                  ⇄
                </Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.ctrlBtn} onPress={handlePrevPress}>
                <Text style={styles.skipCtrl}>⏮</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.playCircle}
                disabled={!isRemote && isLoadingTrack}
                onPress={handlePlayPausePress}
              >
                {!isRemote && isLoadingTrack ? (
                  <Text style={styles.playCircleIcon}>…</Text>
                ) : isPlaying ? (
                  <PauseIcon size={22} color={colors.bgBase} />
                ) : (
                  <PlayIcon size={22} color={colors.bgBase} />
                )}
              </TouchableOpacity>

              <TouchableOpacity style={styles.ctrlBtn} onPress={handleNextPress}>
                <Text style={styles.skipCtrl}>⏭</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.ctrlBtn}
                disabled={isRemote}
                onPress={cycleRepeatMode}
              >
                <Text
                  style={[
                    styles.subCtrl,
                    repeatMode !== 'OFF' && { color: colors.accent },
                    isRemote && { opacity: 0.4 },
                  ]}
                >
                  {repeatMode === 'ONE' ? '↻1' : '↻'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Remote Volume slider (shown in pilot mode) */}
            {isRemote ? (
              <View style={styles.volumeRow}>
                <TouchableOpacity
                  style={styles.volStepBtn}
                  onPress={() =>
                    sendRemoteCommand('SET_VOLUME', {
                      volume: Math.max(0, Math.round((remoteVolume - 0.1) * 100) / 100),
                    })
                  }
                >
                  <Text style={styles.volIcon}>🔈</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  activeOpacity={0.9}
                  style={styles.volTouch}
                  onLayout={handleVolBarLayout}
                  onPress={(e) => handleVolumePress(e.nativeEvent.locationX)}
                >
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.volumeFill,
                        { width: `${Math.round(remoteVolume * 100)}%` },
                      ]}
                    />
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.volStepBtn}
                  onPress={() =>
                    sendRemoteCommand('SET_VOLUME', {
                      volume: Math.min(1, Math.round((remoteVolume + 0.1) * 100) / 100),
                    })
                  }
                >
                  <Text style={styles.volIcon}>🔊</Text>
                </TouchableOpacity>
                <Text style={styles.volPct}>{Math.round(remoteVolume * 100)}%</Text>
              </View>
            ) : null}

            {/* Bottom pills: Devices picker + Autoplay + Queue */}
            <View style={styles.pillsRow}>
              <TouchableOpacity
                style={[
                  isRemote ? styles.pillAccent : styles.pill,
                  { flexDirection: 'row', alignItems: 'center', gap: 7 },
                ]}
                onPress={onOpenDevices}
              >
                <MonitorSpeakerIcon
                  size={14}
                  color={isRemote ? colors.accentSoftText : colors.textSecondary}
                />
                <Text style={isRemote ? styles.pillAccentText : styles.pillText}>
                  {isRemote
                    ? `Odtwarzane na: ${receiverName || 'Komputer'}`
                    : 'Odtwarzane na: Ten telefon'}
                </Text>
              </TouchableOpacity>

              {!isRemote ? (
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
              ) : null}

              <TouchableOpacity
                style={styles.pill}
                onPress={() => setActivePanel('queue')}
              >
                <Text style={styles.pillText}>Kolejka ({queue.length})</Text>
              </TouchableOpacity>
            </View>

            {/* Track info footer */}
            <View style={styles.infoBox}>
              <Text style={styles.infoText} numberOfLines={2}>
                {isRemote
                  ? `Sterowanie zdalne po Wi-Fi · ${formatProviderLabel(currentTrack.sourceProvider)}`
                  : `${formatProviderLabel(currentTrack.sourceProvider)}${
                      currentTrack.album ? ` · ${currentTrack.album}` : ''
                    }${
                      playback?.mode === 'PRESIGNED_URL'
                        ? ' · R2 Direct'
                        : playback?.mode === 'PROXY_STREAM'
                          ? ' · Live Stream'
                          : ''
                    }`}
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
    paddingTop: 12,
    paddingBottom: 18,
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
  remoteBanner: {
    marginTop: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: colors.accentSurface,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    gap: 8,
  },
  remoteBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  remoteDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
  remoteBannerTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  handoffBackBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.accentBorder,
    backgroundColor: 'rgba(20, 19, 26, 0.5)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  handoffBackText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.accentSoftText,
  },
  artworkWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  artworkCard: {
    width: 268,
    height: 268,
    borderRadius: 20,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artworkCardCompact: {
    width: 210,
    height: 210,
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
    fontSize: 21,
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
  progressSection: { marginTop: 14 },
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
  volumeFill: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.textSecondary,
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
    marginTop: 8,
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
  volumeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
  },
  volStepBtn: { padding: 4 },
  volIcon: { fontSize: 15 },
  volTouch: { flex: 1, paddingVertical: 8 },
  volPct: {
    width: 36,
    fontSize: 11,
    color: colors.textDim,
    textAlign: 'right',
  },
  pillsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
    flexWrap: 'wrap',
  },
  pill: {
    borderWidth: 1,
    borderColor: colors.borderPill,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 7,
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
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  pillAccentText: {
    fontSize: 12,
    color: colors.accentSoftText,
    fontWeight: '600',
  },
  infoBox: {
    marginTop: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: colors.bgSurface,
    borderRadius: 12,
  },
  infoText: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  queueWrap: { flex: 1, marginTop: 14 },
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
    padding: 28,
    gap: 12,
  },
  artworkEmpty: {
    width: 170,
    height: 170,
    borderRadius: 20,
    backgroundColor: colors.bgElevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: colors.textPrimary },
  emptySub: {
    fontSize: 13,
    color: colors.textDim,
    textAlign: 'center',
  },
  lyricsHint: {
    fontSize: 14,
    color: colors.textDim,
    textAlign: 'center',
    marginTop: 28,
    lineHeight: 20,
  },
  lyricLineBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  lyricLineActiveBox: {
    backgroundColor: 'rgba(255, 106, 61, 0.14)',
  },
  lyricLineText: {
    fontSize: 16,
    lineHeight: 23,
    color: colors.textMuted,
    fontWeight: '500',
  },
  lyricLineTextActive: {
    color: colors.textPrimary,
    fontWeight: '700',
    fontSize: 17,
  },
  lyricsPlain: {
    fontSize: 15,
    lineHeight: 24,
    color: colors.textSecondary,
  },
  lyricsSource: {
    marginTop: 18,
    fontSize: 11,
    color: colors.textSubtle,
  },
});
