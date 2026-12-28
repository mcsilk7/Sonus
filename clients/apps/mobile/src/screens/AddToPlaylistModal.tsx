import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { PlaylistSummary, Track } from '@sonus/shared';
import { PlaylistCoverCollage } from '../components/PlaylistCoverCollage';
import { mobileApiClient } from '../lib/sonus';
import { colors } from '../theme';

interface AddToPlaylistModalProps {
  visible: boolean;
  track: Track | null;
  playlists: PlaylistSummary[];
  onClose: () => void;
  onPlaylistMutated: () => Promise<void>;
}

export function AddToPlaylistModal({
  visible,
  track,
  playlists,
  onClose,
  onPlaylistMutated,
}: AddToPlaylistModalProps): React.JSX.Element {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creatingBusy, setCreatingBusy] = useState(false);
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (visible) {
      setCreating(false);
      setNewName('');
      setBusyId(null);
      setAddedIds({});
      setFeedback(null);
    }
  }, [visible, track?.id]);

  if (!track) {
    return <></>;
  }

  const handleSelectPlaylist = async (pl: PlaylistSummary) => {
    if (busyId || creatingBusy) {
      return;
    }
    setBusyId(pl.id);
    setFeedback(null);
    try {
      await mobileApiClient.addTrackToPlaylist(pl.id, track.id);
      setAddedIds((prev) => ({ ...prev, [pl.id]: true }));
      setFeedback({ type: 'ok', text: `Dodano do playlisty „${pl.name}”` });
      void onPlaylistMutated();
      setTimeout(() => {
        onClose();
      }, 500);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Nie udało się dodać utworu';
      const friendly = msg.toLowerCase().includes('already')
        ? `Utwór jest już na playliście „${pl.name}”`
        : msg;
      setFeedback({ type: 'err', text: friendly });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateAndAdd = async () => {
    const trimmed = newName.trim();
    if (!trimmed || creatingBusy) {
      return;
    }
    setCreatingBusy(true);
    setFeedback(null);
    try {
      const created = await mobileApiClient.createPlaylist({
        name: trimmed,
        isPublic: false,
      });
      await mobileApiClient.addTrackToPlaylist(created.id, track.id);
      setAddedIds((prev) => ({ ...prev, [created.id]: true }));
      setFeedback({ type: 'ok', text: `Utworzono „${created.name}” i dodano utwór` });
      setNewName('');
      setCreating(false);
      void onPlaylistMutated();
      setTimeout(() => {
        onClose();
      }, 500);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Nie udało się utworzyć playlisty',
      });
    } finally {
      setCreatingBusy(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <TouchableOpacity style={styles.dismissArea} activeOpacity={1} onPress={onClose} />

        <View style={styles.sheet}>
          <View style={styles.handle} />

          {/* Header with track summary */}
          <View style={styles.header}>
            <View style={styles.trackThumb}>
              {track.coverUrl ? (
                <Image source={{ uri: track.coverUrl }} style={styles.fillImg} />
              ) : (
                <Text style={styles.glyph}>♫</Text>
              )}
            </View>
            <View style={styles.headerMeta}>
              <Text style={styles.kicker}>DODAJ DO PLAYLISTY</Text>
              <Text style={styles.trackTitle} numberOfLines={1}>
                {track.title}
              </Text>
              <Text style={styles.trackArtist} numberOfLines={1}>
                {track.artist}
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          {feedback ? (
            <View
              style={[
                styles.feedbackBox,
                feedback.type === 'ok' ? styles.feedbackOk : styles.feedbackErr,
              ]}
            >
              <Text
                style={[
                  styles.feedbackText,
                  feedback.type === 'ok'
                    ? { color: colors.success }
                    : { color: colors.danger },
                ]}
              >
                {feedback.text}
              </Text>
            </View>
          ) : null}

          {/* Create new playlist inline */}
          {creating ? (
            <View style={styles.createRow}>
              <TextInput
                style={styles.createInput}
                placeholder="Nazwa nowej playlisty"
                placeholderTextColor={colors.textSubtle}
                value={newName}
                autoFocus
                onChangeText={setNewName}
                onSubmitEditing={() => void handleCreateAndAdd()}
              />
              <TouchableOpacity
                style={[
                  styles.createSubmit,
                  (!newName.trim() || creatingBusy) && { opacity: 0.45 },
                ]}
                disabled={!newName.trim() || creatingBusy}
                onPress={() => void handleCreateAndAdd()}
              >
                <Text style={styles.createSubmitText}>
                  {creatingBusy ? '…' : 'Dodaj'}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.newPlBtn}
              onPress={() => setCreating(true)}
            >
              <Text style={styles.newPlBtnText}>+ Utwórz nową playlistę</Text>
            </TouchableOpacity>
          )}

          {/* Playlists list */}
          <ScrollView style={styles.list} contentContainerStyle={{ paddingBottom: 16 }}>
            {playlists.length === 0 ? (
              <Text style={styles.emptyText}>
                Nie masz jeszcze żadnej playlisty. Utwórz pierwszą przyciskiem powyżej.
              </Text>
            ) : (
              playlists.map((pl) => {
                const isBusy = busyId === pl.id;
                const isAdded = Boolean(addedIds[pl.id]);
                return (
                  <TouchableOpacity
                    key={pl.id}
                    style={[styles.plRow, isAdded && styles.plRowAdded]}
                    disabled={isBusy}
                    onPress={() => void handleSelectPlaylist(pl)}
                  >
                    <View style={styles.plThumb}>
                      <PlaylistCoverCollage
                        coverUrl={pl.coverUrl}
                        coverUrls={pl.coverUrls}
                        glyphSize={15}
                      />
                    </View>
                    <View style={styles.plMeta}>
                      <Text style={styles.plName} numberOfLines={1}>
                        {pl.name}
                      </Text>
                      <Text style={styles.plCount}>
                        {pl.trackCount} {pl.trackCount === 1 ? 'utwór' : 'utworów'}
                      </Text>
                    </View>
                    {isBusy ? (
                      <ActivityIndicator size="small" color={colors.accent} />
                    ) : isAdded ? (
                      <Text style={styles.addedMark}>✓</Text>
                    ) : (
                      <Text style={styles.addMark}>+</Text>
                    )}
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 9, 14, 0.72)',
    justifyContent: 'flex-end',
  },
  dismissArea: { flex: 1 },
  sheet: {
    backgroundColor: colors.bgSurface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: colors.borderPill,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 24,
    maxHeight: '76%',
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.borderPill,
    alignSelf: 'center',
    marginBottom: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
  },
  trackThumb: {
    width: 46,
    height: 46,
    borderRadius: 10,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fillImg: { width: '100%', height: '100%' },
  glyph: { fontSize: 16, color: colors.textSubtle },
  headerMeta: { flex: 1 },
  kicker: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.accentSoftText,
    letterSpacing: 0.7,
  },
  trackTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 2,
  },
  trackArtist: { fontSize: 12, color: colors.textDim, marginTop: 1 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.bgControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: { fontSize: 14, color: colors.textSecondary, fontWeight: '700' },
  feedbackBox: {
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
  },
  feedbackOk: { backgroundColor: 'rgba(107, 163, 107, 0.14)' },
  feedbackErr: { backgroundColor: 'rgba(229, 100, 90, 0.14)' },
  feedbackText: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  newPlBtn: {
    marginTop: 14,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: colors.accentSurface,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    alignItems: 'center',
  },
  newPlBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.accentSoftText,
  },
  createRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  createInput: {
    flex: 1,
    backgroundColor: colors.bgBase,
    borderWidth: 1,
    borderColor: colors.borderPill,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: colors.textPrimary,
    fontSize: 13,
  },
  createSubmit: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  createSubmitText: { color: colors.bgBase, fontWeight: '700', fontSize: 13 },
  list: { marginTop: 12 },
  emptyText: {
    textAlign: 'center',
    color: colors.textDim,
    fontSize: 13,
    paddingVertical: 20,
  },
  plRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderRow,
    borderRadius: 10,
  },
  plRowAdded: { backgroundColor: 'rgba(107, 163, 107, 0.12)' },
  plThumb: {
    width: 42,
    height: 42,
    borderRadius: 8,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  plMeta: { flex: 1 },
  plName: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  plCount: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  addMark: {
    fontSize: 20,
    color: colors.accentSoftText,
    fontWeight: '600',
    paddingHorizontal: 6,
  },
  addedMark: {
    fontSize: 17,
    color: colors.success,
    fontWeight: '700',
    paddingHorizontal: 6,
  },
});
