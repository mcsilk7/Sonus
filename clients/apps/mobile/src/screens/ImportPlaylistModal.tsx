import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import {
  SonusApiError,
  type ImportJobResponse,
  type PlaylistSummary,
  type UnmatchedReason,
  type UnmatchedTrack,
} from '@sonus/shared';
import { mobileApiClient } from '../lib/sonus';
import { colors } from '../theme';

const ACCEPTED_EXTENSIONS = ['.csv', '.m3u', '.m3u8', '.json'];
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

type ImportTargetMode = 'new' | 'existing';

interface PickedFileState {
  uri: string;
  name: string;
  size: number | null;
  mimeType: string;
}

interface ImportPlaylistModalProps {
  visible: boolean;
  playlists: PlaylistSummary[];
  activeJob: ImportJobResponse | null;
  onClose: () => void;
  onJobStarted: (job: ImportJobResponse) => void;
  onClearActiveJob: () => void;
  onOpenPlaylist: (playlistId: string) => void;
  onSearchManual: (query: string) => void;
}

function isSupportedFile(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function derivePlaylistName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^.]+$/, '');
  return withoutExt.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function reasonLabel(reason: UnmatchedReason): string {
  switch (reason) {
    case 'NOT_FOUND':
      return 'Nie znaleziono';
    case 'LOW_CONFIDENCE':
      return 'Niska trafność';
    case 'ERROR':
      return 'Błąd';
    default:
      return reason;
  }
}

export function ImportPlaylistModal({
  visible,
  playlists,
  activeJob,
  onClose,
  onJobStarted,
  onClearActiveJob,
  onOpenPlaylist,
  onSearchManual,
}: ImportPlaylistModalProps): React.JSX.Element {
  const [selectedFile, setSelectedFile] = useState<PickedFileState | null>(null);
  const [targetMode, setTargetMode] = useState<ImportTargetMode>('new');
  const [playlistName, setPlaylistName] = useState('');
  const [targetPlaylistId, setTargetPlaylistId] = useState('');
  const [includeSoundCloud, setIncludeSoundCloud] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unmatchedExpanded, setUnmatchedExpanded] = useState(true);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    if (playlists.length > 0 && !targetPlaylistId) {
      setTargetPlaylistId(playlists[0].id);
    }
  }, [visible, playlists, targetPlaylistId]);

  const handlePickDocument = async () => {
    setError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }
      const asset = result.assets[0];
      const name = asset.name || 'playlist.csv';
      if (!isSupportedFile(name)) {
        setError('Nieobsługiwany format. Wybierz plik .csv, .m3u, .m3u8 lub .json.');
        return;
      }
      if (asset.size !== undefined && asset.size > MAX_FILE_SIZE_BYTES) {
        setError('Plik przekracza maksymalny limit 5 MB.');
        return;
      }
      setSelectedFile({
        uri: asset.uri,
        name,
        size: asset.size ?? null,
        mimeType: asset.mimeType ?? 'application/octet-stream',
      });
      if (!playlistName.trim()) {
        setPlaylistName(derivePlaylistName(name));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się wybrać pliku.');
    }
  };

  const handleStartImport = async () => {
    if (!selectedFile || uploading) {
      return;
    }
    if (targetMode === 'existing' && !targetPlaylistId) {
      setError('Wybierz istniejącą playlistę docelową.');
      return;
    }

    setUploading(true);
    setError(null);
    try {
      const started = await mobileApiClient.importPlaylistFromFile({
        file: {
          uri: selectedFile.uri,
          name: selectedFile.name,
          type: selectedFile.mimeType,
        },
        fileName: selectedFile.name,
        playlistName: targetMode === 'new' ? playlistName.trim() || undefined : undefined,
        targetPlaylistId: targetMode === 'existing' ? targetPlaylistId : undefined,
        includeSoundCloudFallback: includeSoundCloud,
      });

      const nowIso = new Date().toISOString();
      onJobStarted({
        jobId: started.jobId,
        status: started.status,
        processedCount: 0,
        totalCount: started.totalTracks,
        matchedCount: 0,
        unmatchedCount: 0,
        playlistId: started.targetPlaylistId,
        playlistName: started.playlistName,
        sourceFileName: selectedFile.name,
        includeSoundCloudFallback: includeSoundCloud,
        unmatchedTracks: [],
        errorMessage: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      setSelectedFile(null);
      setPlaylistName('');
    } catch (err) {
      if (err instanceof SonusApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Nie udało się wysłać pliku do importu.');
      }
    } finally {
      setUploading(false);
    }
  };

  const handleManualSearch = (item: UnmatchedTrack) => {
    const q = [item.artist, item.title].filter(Boolean).join(' ').trim();
    if (!q) return;
    onClose();
    onSearchManual(q);
  };

  const isRunning = activeJob?.status === 'QUEUED' || activeJob?.status === 'PROCESSING';
  const isCompleted = activeJob?.status === 'COMPLETED';
  const isFailed = activeJob?.status === 'FAILED';

  const progressPercent =
    activeJob && activeJob.totalCount > 0
      ? Math.min(100, Math.round((activeJob.processedCount / activeJob.totalCount) * 100))
      : 0;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!uploading) onClose();
      }}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <TouchableOpacity
          style={styles.backdropTap}
          activeOpacity={1}
          onPress={() => {
            if (!uploading) onClose();
          }}
        />

        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>
                {isRunning
                  ? 'Importowanie playlisty…'
                  : isCompleted
                    ? 'Import zakończony'
                    : isFailed
                      ? 'Import nie powiódł się'
                      : 'Importuj playlistę'}
              </Text>
              <Text style={styles.subtitle} numberOfLines={2}>
                {activeJob
                  ? `${activeJob.playlistName} · ${activeJob.sourceFileName}`
                  : 'CSV (Exportify / Spotify), M3U / M3U8 lub JSON · maks. 5 MB / 500 utworów'}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              disabled={uploading}
              onPress={onClose}
            >
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            style={{ maxHeight: 460 }}
            contentContainerStyle={{ gap: 14, paddingBottom: 4 }}
            showsVerticalScrollIndicator={false}
          >
            {/* LIVE PROGRESS */}
            {activeJob && isRunning ? (
              <View style={{ gap: 12 }}>
                <View style={styles.box}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.boxTitle}>
                      {activeJob.status === 'QUEUED'
                        ? 'Oczekuje w kolejce…'
                        : 'Dopasowywanie utworów…'}
                    </Text>
                    <Text style={styles.counterText}>
                      {activeJob.processedCount} / {activeJob.totalCount} ({progressPercent}%)
                    </Text>
                  </View>

                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${Math.max(4, progressPercent)}%` },
                      ]}
                    />
                  </View>

                  <View style={styles.statsRow}>
                    <Text style={styles.statText}>
                      Dopasowano:{' '}
                      <Text style={{ color: '#6CC070', fontWeight: '700' }}>
                        {activeJob.matchedCount}
                      </Text>
                    </Text>
                    <Text style={styles.statText}>
                      Niedopasowane:{' '}
                      <Text style={{ color: '#e59a5a', fontWeight: '700' }}>
                        {activeJob.unmatchedCount}
                      </Text>
                    </Text>
                  </View>
                </View>

                <Text style={styles.hintText}>
                  Możesz zamknąć to okno — import będzie kontynuowany w tle.
                </Text>

                <TouchableOpacity style={styles.secondaryBtn} onPress={onClose}>
                  <Text style={styles.secondaryBtnText}>Zamknij i pracuj w tle</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* SUMMARY */}
            {activeJob && (isCompleted || isFailed) ? (
              <View style={{ gap: 12 }}>
                <View
                  style={[
                    styles.box,
                    {
                      borderColor: isFailed
                        ? 'rgba(229, 100, 90, 0.45)'
                        : 'rgba(108, 192, 112, 0.4)',
                    },
                  ]}
                >
                  {isFailed ? (
                    <Text style={styles.errorText}>
                      {activeJob.errorMessage || 'Wystąpił błąd podczas importu playlisty.'}
                    </Text>
                  ) : (
                    <View style={{ gap: 10 }}>
                      <Text style={styles.summaryBig}>
                        Zaimportowano {activeJob.matchedCount} z {activeJob.totalCount} utworów
                      </Text>
                      <Text style={styles.statText}>
                        Playlista: {activeJob.playlistName}
                      </Text>
                      {activeJob.playlistId ? (
                        <TouchableOpacity
                          style={styles.primaryBtn}
                          onPress={() => {
                            const pid = activeJob.playlistId;
                            onClose();
                            if (pid) onOpenPlaylist(pid);
                          }}
                        >
                          <Text style={styles.primaryBtnText}>Otwórz playlistę</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  )}
                </View>

                {activeJob.unmatchedTracks.length > 0 ? (
                  <View style={styles.box}>
                    <TouchableOpacity
                      style={styles.rowBetween}
                      onPress={() => setUnmatchedExpanded((p) => !p)}
                    >
                      <Text style={styles.boxTitle}>
                        Niedopasowane utwory ({activeJob.unmatchedTracks.length})
                      </Text>
                      <Text style={styles.chevronText}>
                        {unmatchedExpanded ? '▲' : '▼'}
                      </Text>
                    </TouchableOpacity>

                    {unmatchedExpanded ? (
                      <View style={{ marginTop: 10, gap: 8 }}>
                        {activeJob.unmatchedTracks.map((item, idx) => (
                          <View
                            key={`${item.index}-${idx}`}
                            style={styles.unmatchedRow}
                          >
                            <View style={{ flex: 1 }}>
                              <Text style={styles.unmatchedTitle} numberOfLines={1}>
                                {item.title}
                              </Text>
                              <Text style={styles.unmatchedSub} numberOfLines={1}>
                                {item.artist || 'Nieznany wykonawca'} ·{' '}
                                {reasonLabel(item.reason)}
                              </Text>
                            </View>
                            <TouchableOpacity
                              style={styles.searchPillBtn}
                              onPress={() => handleManualSearch(item)}
                            >
                              <Text style={styles.searchPillText}>Szukaj</Text>
                            </TouchableOpacity>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                ) : null}

                <View style={styles.btnRow}>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { flex: 1 }]}
                    onPress={onClearActiveJob}
                  >
                    <Text style={styles.secondaryBtnText}>Nowy import</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.primaryBtn, { flex: 1 }]}
                    onPress={onClose}
                  >
                    <Text style={styles.primaryBtnText}>Zamknij</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {/* UPLOAD FORM */}
            {!activeJob ? (
              <View style={{ gap: 14 }}>
                <TouchableOpacity
                  style={styles.fileDropBox}
                  disabled={uploading}
                  onPress={() => void handlePickDocument()}
                >
                  {selectedFile ? (
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fileName} numberOfLines={1}>
                          {selectedFile.name}
                        </Text>
                        <Text style={styles.fileMeta}>
                          {formatBytes(selectedFile.size) || 'Wybrany plik'} · stuknij, aby zmienić
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.clearFileBtn}
                        onPress={() => setSelectedFile(null)}
                      >
                        <Text style={styles.closeBtnText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={{ alignItems: 'center', gap: 4 }}>
                      <Text style={styles.filePickerTitle}>Wybierz plik z urządzenia</Text>
                      <Text style={styles.fileMeta}>.csv · .m3u · .m3u8 · .json</Text>
                    </View>
                  )}
                </TouchableOpacity>

                {/* Target selector */}
                <View style={{ gap: 8 }}>
                  <Text style={styles.fieldLabel}>Cel importu</Text>
                  <View style={styles.modeRow}>
                    <TouchableOpacity
                      style={[styles.modePill, targetMode === 'new' && styles.modePillActive]}
                      onPress={() => setTargetMode('new')}
                    >
                      <Text
                        style={[
                          styles.modePillText,
                          targetMode === 'new' && styles.modePillTextActive,
                        ]}
                      >
                        Nowa playlista
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.modePill,
                        targetMode === 'existing' && styles.modePillActive,
                        playlists.length === 0 && { opacity: 0.4 },
                      ]}
                      disabled={playlists.length === 0}
                      onPress={() => {
                        setTargetMode('existing');
                        if (!targetPlaylistId && playlists.length > 0) {
                          setTargetPlaylistId(playlists[0].id);
                        }
                      }}
                    >
                      <Text
                        style={[
                          styles.modePillText,
                          targetMode === 'existing' && styles.modePillTextActive,
                        ]}
                      >
                        Istniejąca
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {targetMode === 'new' ? (
                  <View style={{ gap: 6 }}>
                    <Text style={styles.fieldLabel}>Nazwa playlisty</Text>
                    <TextInput
                      style={styles.textInput}
                      placeholder="Domyślnie z nazwy pliku"
                      placeholderTextColor="#5C5B6E"
                      value={playlistName}
                      onChangeText={setPlaylistName}
                      editable={!uploading}
                    />
                  </View>
                ) : (
                  <View style={{ gap: 6 }}>
                    <Text style={styles.fieldLabel}>Wybierz playlistę</Text>
                    <View style={styles.playlistList}>
                      {playlists.map((pl) => {
                        const selected = pl.id === targetPlaylistId;
                        return (
                          <TouchableOpacity
                            key={pl.id}
                            style={[
                              styles.playlistOption,
                              selected && styles.playlistOptionActive,
                            ]}
                            onPress={() => setTargetPlaylistId(pl.id)}
                          >
                            <Text style={styles.playlistOptionText} numberOfLines={1}>
                              {pl.name}
                            </Text>
                            <Text style={styles.playlistOptionCount}>{pl.trackCount}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}

                {/* SoundCloud fallback switch */}
                <View style={styles.switchRow}>
                  <Text style={styles.switchLabel}>
                    Szukaj także na SoundCloud, jeśli brak na YouTube
                  </Text>
                  <Switch
                    value={includeSoundCloud}
                    onValueChange={setIncludeSoundCloud}
                    disabled={uploading}
                    trackColor={{ false: '#323142', true: 'rgba(255, 106, 61, 0.55)' }}
                    thumbColor={includeSoundCloud ? colors.accent : '#8E8A99'}
                  />
                </View>

                {error ? <Text style={styles.errorText}>{error}</Text> : null}

                <View style={styles.btnRow}>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { flex: 1 }]}
                    disabled={uploading}
                    onPress={onClose}
                  >
                    <Text style={styles.secondaryBtnText}>Anuluj</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.primaryBtn,
                      { flex: 1 },
                      (!selectedFile || uploading) && { opacity: 0.45 },
                    ]}
                    disabled={!selectedFile || uploading}
                    onPress={() => void handleStartImport()}
                  >
                    {uploading ? (
                      <ActivityIndicator size="small" color={colors.bgBase} />
                    ) : (
                      <Text style={styles.primaryBtnText}>Importuj</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 9, 14, 0.78)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  backdropTap: {
    ...StyleSheet.absoluteFillObject,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#1B1A22',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#2E2D3D',
    padding: 20,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 3,
    lineHeight: 17,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#272636',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  box: {
    backgroundColor: colors.bgBase,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#2E2D3D',
    padding: 14,
  },
  boxTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  counterText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#2B2A39',
    overflow: 'hidden',
    marginTop: 10,
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: colors.accent,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 16,
    marginTop: 10,
  },
  statText: {
    fontSize: 12.5,
    color: colors.textSecondary,
  },
  hintText: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  summaryBig: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  chevronText: {
    color: colors.textSecondary,
    fontSize: 12,
  },
  unmatchedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#252432',
  },
  unmatchedTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  unmatchedSub: {
    fontSize: 11.5,
    color: '#e59a5a',
    marginTop: 2,
  },
  searchPillBtn: {
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: '#2A293A',
    borderWidth: 1,
    borderColor: '#3B3A4E',
  },
  searchPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  fileDropBox: {
    backgroundColor: colors.bgBase,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#3B3A4E',
    paddingVertical: 18,
    paddingHorizontal: 14,
  },
  filePickerTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  fileName: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.accent,
  },
  fileMeta: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  clearFileBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#272636',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modePill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#323142',
    backgroundColor: colors.bgBase,
    alignItems: 'center',
  },
  modePillActive: {
    borderColor: colors.accent,
    backgroundColor: 'rgba(255, 106, 61, 0.14)',
  },
  modePillText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  modePillTextActive: {
    color: colors.accent,
  },
  textInput: {
    backgroundColor: colors.bgBase,
    borderWidth: 1,
    borderColor: '#363448',
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
    color: colors.textPrimary,
    fontSize: 14,
  },
  playlistList: {
    backgroundColor: colors.bgBase,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#323142',
    maxHeight: 132,
    overflow: 'hidden',
  },
  playlistOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#232230',
  },
  playlistOptionActive: {
    backgroundColor: 'rgba(255, 106, 61, 0.14)',
  },
  playlistOptionText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
    flex: 1,
    marginRight: 8,
  },
  playlistOptionCount: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: colors.bgBase,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2E2D3D',
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  switchLabel: {
    flex: 1,
    fontSize: 12.5,
    color: colors.textPrimary,
    lineHeight: 18,
  },
  errorText: {
    color: '#e5645a',
    fontSize: 13,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: 999,
    paddingVertical: 11,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: colors.bgBase,
    fontSize: 13.5,
    fontWeight: '700',
  },
  secondaryBtn: {
    backgroundColor: '#272636',
    borderRadius: 999,
    paddingVertical: 11,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: colors.textPrimary,
    fontSize: 13.5,
    fontWeight: '600',
  },
});
