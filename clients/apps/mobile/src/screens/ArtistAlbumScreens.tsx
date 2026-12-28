import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  formatDurationMs,
  unwrapEnrichedTrack,
  type AlbumDetailResponse,
  type ArtistDetailResponse,
  type ExplorePlaylistDetailResponse,
  type Track,
} from '@sonus/shared';
import { HeartIcon } from '../components/HeartIcon';
import { PlaylistAddIcon } from '../components/PlaybackIcons';
import { playQueueSmart } from '../connect/connectManager';
import {
  mobileApiClient,
  useMobileOfflineStore,
  useMobilePlayerStore,
} from '../lib/sonus';
import { colors } from '../theme';

interface ArtistScreenProps {
  browseId: string;
  onBack: () => void;
  onOpenArtist: (browseId: string) => void;
  onOpenAlbum: (browseId: string) => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist?: (track: Track) => void;
  onArtistSavedChange?: () => Promise<void>;
}

export function ArtistScreen({
  browseId,
  onBack,
  onOpenArtist,
  onOpenAlbum,
  onToggleLike,
  onAddToPlaylist,
  onArtistSavedChange,
}: ArtistScreenProps): React.JSX.Element {
  const [artist, setArtist] = useState<ArtistDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandBio, setExpandBio] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [savingArtist, setSavingArtist] = useState(false);

  const shuffle = useMobilePlayerStore((s) => s.shuffle);
  const toggleShuffle = useMobilePlayerStore((s) => s.toggleShuffle);
  const downloadedTracks = useMobileOfflineStore((s) => s.downloadedTracks);
  const downloadQueue = useMobileOfflineStore((s) => s.downloadQueue);
  const downloadTrack = useMobileOfflineStore((s) => s.downloadTrack);
  const addToQueue = useMobilePlayerStore((s) => s.addToQueue);
  const [queuedNotice, setQueuedNotice] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void mobileApiClient
      .getArtist(browseId)
      .then((res) => {
        if (active) {
          setArtist(res);
          setIsSaved(Boolean(res.saved));
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Błąd ładowania artysty');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [browseId]);

  const sourceTracks =
    artist?.topTracks && artist.topTracks.length > 0
      ? artist.topTracks
      : (artist?.topSongs ?? []);
  const topTracks: Track[] = sourceTracks.map(unwrapEnrichedTrack);

  const handleToggleSaveArtist = async () => {
    if (!artist || savingArtist) {
      return;
    }
    setSavingArtist(true);
    try {
      if (isSaved) {
        await mobileApiClient.unsaveArtist(artist.browseId);
        setIsSaved(false);
      } else {
        await mobileApiClient.saveArtist(artist.browseId);
        setIsSaved(true);
      }
      if (onArtistSavedChange) {
        await onArtistSavedChange();
      }
    } catch {
      // Ignore transient error
    } finally {
      setSavingArtist(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.iconBtn} onPress={onBack}>
          <Text style={styles.topIcon}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.topTitle} numberOfLines={1}>
          {artist?.name ?? 'Artysta'}
        </Text>
        <View style={styles.iconBtn} />
      </View>

      {loading ? (
        <View style={styles.centerWrap}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : error || !artist ? (
        <View style={styles.centerWrap}>
          <Text style={styles.errText}>{error ?? 'Nie znaleziono artysty'}</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.heroCard}>
            {artist.bannerUrl ? (
              <Image source={{ uri: artist.bannerUrl }} style={styles.heroBanner} />
            ) : null}
            <View style={styles.heroBody}>
              <Text style={styles.heroKicker}>ARTYSTA</Text>
              <Text style={styles.heroName}>{artist.name}</Text>
              {artist.subscribers ? (
                <Text style={styles.heroSub}>{artist.subscribers}</Text>
              ) : null}
              <View style={[styles.heroActions, { flexWrap: 'wrap' }]}>
                <TouchableOpacity
                  style={styles.playPill}
                  disabled={topTracks.length === 0}
                  onPress={() => void playQueueSmart(topTracks, 0)}
                >
                  <Text style={styles.playPillText}>▶ Odtwórz popularne</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={isSaved ? styles.savedPill : styles.outlinePill}
                  disabled={savingArtist}
                  onPress={() => void handleToggleSaveArtist()}
                >
                  <Text style={isSaved ? styles.savedPillText : styles.outlinePillText}>
                    {savingArtist
                      ? 'Zapisywanie…'
                      : isSaved
                        ? '✓ Zapisano'
                        : '+ Zapisz artystę'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.outlinePill}
                  disabled={topTracks.length === 0}
                  onPress={() => {
                    if (!shuffle) toggleShuffle();
                    if (topTracks.length > 0) {
                      void playQueueSmart(topTracks, Math.floor(Math.random() * topTracks.length));
                    }
                  }}
                >
                  <Text style={styles.outlinePillText}>⇄ Losowo</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {artist.description ? (
            <TouchableOpacity
              style={styles.bioCard}
              activeOpacity={0.85}
              onPress={() => setExpandBio((prev) => !prev)}
            >
              <Text style={styles.bioText} numberOfLines={expandBio ? undefined : 3}>
                {artist.description}
              </Text>
              {artist.description.length > 140 ? (
                <Text style={styles.bioToggle}>
                  {expandBio ? 'Pokaż mniej' : 'Czytaj więcej'}
                </Text>
              ) : null}
            </TouchableOpacity>
          ) : null}

          {topTracks.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Popularne utwory</Text>
              {topTracks.slice(0, 10).map((track, idx) => {
                const isDl = Boolean(downloadedTracks[track.id]);
                const task = downloadQueue[track.id];
                const thumbUri = downloadedTracks[track.id]?.localCoverUri ?? track.coverUrl;
                return (
                  <TouchableOpacity
                    key={track.id}
                    style={styles.trackRow}
                    onPress={() => void playQueueSmart(topTracks, idx)}
                  >
                    <View style={styles.trackThumb}>
                      {thumbUri ? (
                        <Image source={{ uri: thumbUri }} style={styles.fillImg} />
                      ) : (
                        <Text style={styles.trackIdx}>{idx + 1}</Text>
                      )}
                    </View>
                    <View style={styles.flexOne}>
                      <Text style={styles.trackTitle} numberOfLines={1}>
                        {track.title}
                      </Text>
                      <TouchableOpacity
                        disabled={!track.albumBrowseId}
                        onPress={() => {
                          if (track.albumBrowseId) onOpenAlbum(track.albumBrowseId);
                        }}
                      >
                        <Text
                          style={[
                            styles.trackSub,
                            track.albumBrowseId ? { color: colors.accentSoftText } : undefined,
                          ]}
                          numberOfLines={1}
                        >
                          {track.album || track.artist}
                        </Text>
                      </TouchableOpacity>
                    </View>
                    <TouchableOpacity
                      style={styles.tapBtn}
                      onPress={() => void downloadTrack(track)}
                    >
                      <Text
                        style={[
                          styles.dlText,
                          isDl && { color: colors.success },
                          task && { color: colors.accent },
                        ]}
                      >
                        {task?.status === 'downloading'
                          ? `${task.progress}%`
                          : isDl
                            ? '✓'
                            : '↓'}
                      </Text>
                    </TouchableOpacity>
                    {onAddToPlaylist ? (
                      <TouchableOpacity
                        style={styles.tapBtn}
                        onPress={() => onAddToPlaylist(track)}
                      >
                        <PlaylistAddIcon size={15} color={colors.textSecondary} />
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity
                      style={styles.tapBtn}
                      onPress={() => void onToggleLike(track)}
                    >
                      <HeartIcon filled={Boolean(track.liked)} size={16} />
                    </TouchableOpacity>
                    <Text style={styles.durText}>{formatDurationMs(track.durationMs)}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}

          {artist.albums.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Albumy</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.hRow}>
                  {artist.albums.map((alb) => (
                    <TouchableOpacity
                      key={alb.browseId}
                      style={styles.releaseCard}
                      onPress={() => onOpenAlbum(alb.browseId)}
                    >
                      <View style={styles.releaseThumb}>
                        {alb.thumbnailUrl ? (
                          <Image source={{ uri: alb.thumbnailUrl }} style={styles.fillImg} />
                        ) : (
                          <Text style={styles.glyph}>◎</Text>
                        )}
                      </View>
                      <Text style={styles.releaseTitle} numberOfLines={1}>
                        {alb.title}
                      </Text>
                      <Text style={styles.releaseSub} numberOfLines={1}>
                        {alb.year || 'Album'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>
            </View>
          ) : null}

          {artist.singles.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Single i EP</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.hRow}>
                  {artist.singles.map((sng) => (
                    <TouchableOpacity
                      key={sng.browseId}
                      style={styles.releaseCard}
                      onPress={() => onOpenAlbum(sng.browseId)}
                    >
                      <View style={styles.releaseThumb}>
                        {sng.thumbnailUrl ? (
                          <Image source={{ uri: sng.thumbnailUrl }} style={styles.fillImg} />
                        ) : (
                          <Text style={styles.glyph}>♫</Text>
                        )}
                      </View>
                      <Text style={styles.releaseTitle} numberOfLines={1}>
                        {sng.title}
                      </Text>
                      <Text style={styles.releaseSub} numberOfLines={1}>
                        {sng.year || 'Singiel'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>
            </View>
          ) : null}

          {artist.relatedArtists.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Podobni artyści</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.hRow}>
                  {artist.relatedArtists.map((rel) => (
                    <TouchableOpacity
                      key={rel.browseId}
                      style={styles.artistCard}
                      onPress={() => onOpenArtist(rel.browseId)}
                    >
                      <View style={styles.artistAvatar}>
                        {rel.thumbnailUrl ? (
                          <Image source={{ uri: rel.thumbnailUrl }} style={styles.fillImg} />
                        ) : (
                          <Text style={styles.glyph}>{rel.name.slice(0, 1).toUpperCase()}</Text>
                        )}
                      </View>
                      <Text style={styles.artistName} numberOfLines={1}>
                        {rel.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>
            </View>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

interface AlbumScreenProps {
  browseId: string;
  onBack: () => void;
  onOpenArtist: (browseId: string) => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist?: (track: Track) => void;
  onAlbumSavedChange?: () => Promise<void>;
}

export function AlbumScreen({
  browseId,
  onBack,
  onOpenArtist,
  onToggleLike,
  onAddToPlaylist,
  onAlbumSavedChange,
}: AlbumScreenProps): React.JSX.Element {
  const [album, setAlbum] = useState<AlbumDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaved, setIsSaved] = useState(false);
  const [savingAlbum, setSavingAlbum] = useState(false);

  const downloadedTracks = useMobileOfflineStore((s) => s.downloadedTracks);
  const downloadQueue = useMobileOfflineStore((s) => s.downloadQueue);
  const downloadTrack = useMobileOfflineStore((s) => s.downloadTrack);
  const addToQueue = useMobilePlayerStore((s) => s.addToQueue);
  const [queuedNotice, setQueuedNotice] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void mobileApiClient
      .getAlbum(browseId)
      .then((res) => {
        if (active) {
          setAlbum(res);
          setIsSaved(Boolean(res.saved));
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Błąd ładowania albumu');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [browseId]);

  const tracks: Track[] = (album?.tracks ?? []).map(unwrapEnrichedTrack);

  const handleToggleSaveAlbum = async () => {
    if (!album || savingAlbum) {
      return;
    }
    setSavingAlbum(true);
    try {
      if (isSaved) {
        await mobileApiClient.unsaveAlbum(album.browseId);
        setIsSaved(false);
      } else {
        await mobileApiClient.saveAlbum(album.browseId);
        setIsSaved(true);
      }
      if (onAlbumSavedChange) {
        await onAlbumSavedChange();
      }
    } catch {
      // Ignore transient error
    } finally {
      setSavingAlbum(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.iconBtn} onPress={onBack}>
          <Text style={styles.topIcon}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.topTitle} numberOfLines={1}>
          {album?.title ?? 'Album'}
        </Text>
        <View style={styles.iconBtn} />
      </View>

      {loading ? (
        <View style={styles.centerWrap}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : error || !album ? (
        <View style={styles.centerWrap}>
          <Text style={styles.errText}>{error ?? 'Nie znaleziono albumu'}</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.albumHero}>
            <View style={styles.albumCover}>
              {album.coverUrl ? (
                <Image source={{ uri: album.coverUrl }} style={styles.fillImg} />
              ) : (
                <Text style={styles.glyph}>◎</Text>
              )}
            </View>
            <Text style={styles.albumTitle}>{album.title}</Text>
            <TouchableOpacity
              disabled={!album.artistBrowseId}
              onPress={() => {
                if (album.artistBrowseId) onOpenArtist(album.artistBrowseId);
              }}
            >
              <Text
                style={[
                  styles.albumArtist,
                  album.artistBrowseId ? { color: colors.accentSoftText } : undefined,
                ]}
              >
                {album.artist}
                {album.year ? ` · ${album.year}` : ''}
              </Text>
            </TouchableOpacity>
            <View style={[styles.heroActions, { flexWrap: 'wrap', justifyContent: 'center' }]}>
              <TouchableOpacity
                style={styles.playPill}
                disabled={tracks.length === 0}
                onPress={() => void playQueueSmart(tracks, 0)}
              >
                <Text style={styles.playPillText}>▶ Odtwórz album ({tracks.length})</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={isSaved ? styles.savedPill : styles.outlinePill}
                disabled={savingAlbum}
                onPress={() => void handleToggleSaveAlbum()}
              >
                <Text style={isSaved ? styles.savedPillText : styles.outlinePillText}>
                  {savingAlbum
                    ? 'Zapisywanie…'
                    : isSaved
                      ? '✓ Zapisano'
                      : '+ Zapisz album'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.outlinePill}
                disabled={tracks.length === 0}
                onPress={() => {
                  for (const track of tracks) {
                    addToQueue(track);
                  }
                  setQueuedNotice(true);
                }}
              >
                <Text style={styles.outlinePillText}>
                  {queuedNotice ? '✓ W kolejce' : '+ Do kolejki'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.section}>
            {tracks.map((track, idx) => {
              const isDl = Boolean(downloadedTracks[track.id]);
              const task = downloadQueue[track.id];
              return (
                <TouchableOpacity
                  key={track.id}
                  style={styles.trackRow}
                  onPress={() => void playQueueSmart(tracks, idx)}
                >
                  <Text style={styles.trackIdx}>{idx + 1}</Text>
                  <View style={styles.flexOne}>
                    <Text style={styles.trackTitle} numberOfLines={1}>
                      {track.title}
                    </Text>
                    <Text style={styles.trackSub} numberOfLines={1}>
                      {track.artist}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.tapBtn}
                    onPress={() => void downloadTrack(track)}
                  >
                    <Text
                      style={[
                        styles.dlText,
                        isDl && { color: colors.success },
                        task && { color: colors.accent },
                      ]}
                    >
                      {task?.status === 'downloading'
                        ? `${task.progress}%`
                        : isDl
                          ? '✓'
                          : '↓'}
                    </Text>
                  </TouchableOpacity>
                  {onAddToPlaylist ? (
                    <TouchableOpacity
                      style={styles.tapBtn}
                      onPress={() => onAddToPlaylist(track)}
                    >
                      <PlaylistAddIcon size={15} color={colors.textSecondary} />
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    style={styles.tapBtn}
                    onPress={() => void onToggleLike(track)}
                  >
                    <HeartIcon filled={Boolean(track.liked)} size={16} />
                  </TouchableOpacity>
                  <Text style={styles.durText}>{formatDurationMs(track.durationMs)}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

interface ExplorePlaylistScreenProps {
  playlistId: string;
  titleHint?: string;
  onBack: () => void;
  onOpenArtist: (browseId: string) => void;
  onOpenAlbum: (browseId: string) => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist?: (track: Track) => void;
  onPlaylistSaved: () => Promise<void>;
}

export function ExplorePlaylistScreen({
  playlistId,
  titleHint,
  onBack,
  onOpenArtist,
  onOpenAlbum,
  onToggleLike,
  onAddToPlaylist,
  onPlaylistSaved,
}: ExplorePlaylistScreenProps): React.JSX.Element {
  const [detail, setDetail] = useState<ExplorePlaylistDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addToQueue = useMobilePlayerStore((s) => s.addToQueue);
  const downloadedTracks = useMobileOfflineStore((s) => s.downloadedTracks);
  const downloadQueue = useMobileOfflineStore((s) => s.downloadQueue);
  const downloadTrack = useMobileOfflineStore((s) => s.downloadTrack);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setSavedOk(false);
    void mobileApiClient
      .getExplorePlaylist(playlistId, 50)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Błąd ładowania playlisty');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [playlistId]);

  const tracks: Track[] = (detail?.tracks ?? []).map(unwrapEnrichedTrack);

  const handleSave = async () => {
    if (saving || savedOk) {
      return;
    }
    setSaving(true);
    try {
      await mobileApiClient.saveExplorePlaylist(playlistId, {
        isPublic: false,
        limit: 50,
      });
      setSavedOk(true);
      await onPlaylistSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zapisać playlisty');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.iconBtn} onPress={onBack}>
          <Text style={styles.topIcon}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.topTitle} numberOfLines={1}>
          {detail?.title ?? titleHint ?? 'Playlista'}
        </Text>
        <View style={styles.iconBtn} />
      </View>

      {loading ? (
        <View style={styles.centerWrap}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : error || !detail ? (
        <View style={styles.centerWrap}>
          <Text style={styles.errText}>{error ?? 'Nie znaleziono playlisty'}</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.albumHero}>
            <View style={styles.albumCover}>
              {detail.coverUrl ? (
                <Image source={{ uri: detail.coverUrl }} style={styles.fillImg} />
              ) : (
                <Text style={styles.glyph}>♫</Text>
              )}
            </View>
            <Text style={styles.heroKicker}>POPULARNA PLAYLISTA</Text>
            <Text style={styles.albumTitle}>{detail.title}</Text>
            <Text style={styles.albumArtist}>
              {detail.author ? `${detail.author} · ` : ''}
              {tracks.length} utworów
            </Text>
            {detail.description ? (
              <Text style={[styles.bioText, { textAlign: 'center', marginTop: 4 }]} numberOfLines={3}>
                {detail.description}
              </Text>
            ) : null}

            <View style={[styles.heroActions, { flexWrap: 'wrap', justifyContent: 'center' }]}>
              <TouchableOpacity
                style={styles.playPill}
                disabled={tracks.length === 0}
                onPress={() => void playQueueSmart(tracks, 0)}
              >
                <Text style={styles.playPillText}>▶ Odtwórz wszystko</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={savedOk ? styles.savedPill : styles.outlinePill}
                disabled={tracks.length === 0 || saving || savedOk}
                onPress={() => void handleSave()}
              >
                <Text style={savedOk ? styles.savedPillText : styles.outlinePillText}>
                  {saving
                    ? 'Zapisywanie…'
                    : savedOk
                      ? '✓ Zapisano w bibliotece'
                      : '+ Zapisz w bibliotece'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.outlinePill}
                disabled={tracks.length === 0}
                onPress={() => {
                  for (const track of tracks) {
                    addToQueue(track);
                  }
                }}
              >
                <Text style={styles.outlinePillText}>+ Kolejka</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.section}>
            {tracks.map((track, idx) => {
              const isDl = Boolean(downloadedTracks[track.id]);
              const task = downloadQueue[track.id];
              const thumbUri = downloadedTracks[track.id]?.localCoverUri ?? track.coverUrl;
              return (
                <TouchableOpacity
                  key={track.id}
                  style={styles.trackRow}
                  onPress={() => void playQueueSmart(tracks, idx)}
                >
                  <View style={styles.trackThumb}>
                    {thumbUri ? (
                      <Image source={{ uri: thumbUri }} style={styles.fillImg} />
                    ) : (
                      <Text style={styles.trackIdx}>{idx + 1}</Text>
                    )}
                  </View>
                  <View style={styles.flexOne}>
                    <Text style={styles.trackTitle} numberOfLines={1}>
                      {track.title}
                    </Text>
                    <View style={styles.inlineMetaRow}>
                      <TouchableOpacity
                        disabled={!track.artistBrowseId}
                        onPress={() => {
                          if (track.artistBrowseId) onOpenArtist(track.artistBrowseId);
                        }}
                      >
                        <Text
                          style={[
                            styles.trackSub,
                            track.artistBrowseId ? { color: colors.accentSoftText } : undefined,
                          ]}
                          numberOfLines={1}
                        >
                          {track.artist}
                        </Text>
                      </TouchableOpacity>
                      {track.album && track.albumBrowseId ? (
                        <TouchableOpacity onPress={() => onOpenAlbum(track.albumBrowseId!)}>
                          <Text style={styles.trackSub} numberOfLines={1}>
                            {' · '}
                            {track.album}
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                  <TouchableOpacity
                    style={styles.tapBtn}
                    onPress={() => void downloadTrack(track)}
                  >
                    <Text
                      style={[
                        styles.dlText,
                        isDl && { color: colors.success },
                        task && { color: colors.accent },
                      ]}
                    >
                      {task?.status === 'downloading'
                        ? `${task.progress}%`
                        : isDl
                          ? '✓'
                          : '↓'}
                    </Text>
                  </TouchableOpacity>
                  {onAddToPlaylist ? (
                    <TouchableOpacity
                      style={styles.tapBtn}
                      onPress={() => onAddToPlaylist(track)}
                    >
                      <PlaylistAddIcon size={15} color={colors.textSecondary} />
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    style={styles.tapBtn}
                    onPress={() => void onToggleLike(track)}
                  >
                    <HeartIcon filled={Boolean(track.liked)} size={16} />
                  </TouchableOpacity>
                  <Text style={styles.durText}>{formatDurationMs(track.durationMs)}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bgBase },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  iconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  topIcon: { fontSize: 28, color: colors.textPrimary, lineHeight: 30 },
  topTitle: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', color: colors.textPrimary },
  centerWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  errText: { color: colors.danger, fontSize: 13, textAlign: 'center' },
  content: { paddingHorizontal: 20, paddingBottom: 120, gap: 22 },
  heroCard: {
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  heroBanner: { width: '100%', height: 150 },
  heroBody: { padding: 16, gap: 6 },
  heroKicker: { fontSize: 11, fontWeight: '700', color: colors.accentSoftText, letterSpacing: 0.6 },
  heroName: { fontSize: 24, fontWeight: '800', color: colors.textPrimary },
  heroSub: { fontSize: 12, color: colors.textDim },
  heroActions: { flexDirection: 'row', gap: 10, marginTop: 10 },
  playPill: {
    backgroundColor: colors.accent,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
  },
  playPillText: { color: colors.bgBase, fontWeight: '700', fontSize: 13 },
  outlinePill: {
    borderWidth: 1,
    borderColor: colors.borderPill,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
  },
  outlinePillText: { color: colors.textPrimary, fontWeight: '600', fontSize: 13 },
  section: { gap: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  trackIdx: { width: 22, fontSize: 12, color: colors.textDim, textAlign: 'center' },
  trackThumb: {
    width: 42,
    height: 42,
    borderRadius: 8,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flexOne: { flex: 1 },
  trackTitle: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  trackSub: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  tapBtn: { padding: 5 },
  dlText: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
  heartText: { fontSize: 15, color: colors.accent },
  durText: { fontSize: 12, color: colors.textDim, width: 38, textAlign: 'right' },
  hRow: { flexDirection: 'row', gap: 12 },
  releaseCard: { width: 132, gap: 6 },
  releaseThumb: {
    width: 132,
    height: 132,
    borderRadius: 12,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  releaseTitle: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  releaseSub: { fontSize: 11, color: colors.textDim },
  artistCard: { width: 96, alignItems: 'center', gap: 6 },
  artistAvatar: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artistName: { fontSize: 12, fontWeight: '600', color: colors.textPrimary, textAlign: 'center' },
  fillImg: { width: '100%', height: '100%' },
  glyph: { fontSize: 28, color: colors.textSubtle },
  albumHero: { alignItems: 'center', gap: 8, paddingTop: 6 },
  albumCover: {
    width: 184,
    height: 184,
    borderRadius: 16,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  albumTitle: { fontSize: 20, fontWeight: '700', color: colors.textPrimary, textAlign: 'center' },
  albumArtist: { fontSize: 14, color: colors.textDim, fontWeight: '600' },
  bioCard: {
    padding: 14,
    borderRadius: 14,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    gap: 6,
  },
  bioText: { fontSize: 13, lineHeight: 19, color: colors.textSecondary },
  bioToggle: { fontSize: 12, fontWeight: '700', color: colors.accentSoftText },
  savedPill: {
    borderWidth: 1,
    borderColor: colors.success,
    backgroundColor: 'rgba(107, 163, 107, 0.14)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
  },
  savedPillText: { color: colors.success, fontWeight: '700', fontSize: 13 },
  inlineMetaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'nowrap' },
});
