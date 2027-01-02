import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  SonusApiError,
  type ImportJobResponse,
  type PlaylistSummary,
  type UnmatchedReason,
  type UnmatchedTrack,
} from '@sonus/shared';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileAudio,
  ListMusic,
  Loader2,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { apiClient } from '../lib/sonus';

const ACCEPTED_EXTENSIONS = ['.csv', '.m3u', '.m3u8', '.json'];
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

type ImportTargetMode = 'new' | 'existing';

interface ImportPlaylistModalProps {
  open: boolean;
  playlists: PlaylistSummary[];
  activeJob: ImportJobResponse | null;
  onClose: () => void;
  onJobStarted: (job: ImportJobResponse) => void;
  onClearActiveJob: () => void;
  onOpenPlaylist: (playlistId: string) => void;
  onSearchManual: (query: string) => void;
}

function derivePlaylistName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^.]+$/, '');
  return withoutExt.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

function isSupportedFile(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function formatBytes(bytes: number): string {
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
      return 'Błąd wyszukiwania';
    default:
      return reason;
  }
}

export function ImportPlaylistModal({
  open,
  playlists,
  activeJob,
  onClose,
  onJobStarted,
  onClearActiveJob,
  onOpenPlaylist,
  onSearchManual,
}: ImportPlaylistModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [targetMode, setTargetMode] = useState<ImportTargetMode>('new');
  const [playlistName, setPlaylistName] = useState('');
  const [targetPlaylistId, setTargetPlaylistId] = useState('');
  const [includeSoundCloud, setIncludeSoundCloud] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unmatchedExpanded, setUnmatchedExpanded] = useState(true);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (playlists.length > 0 && !targetPlaylistId) {
      setTargetPlaylistId(playlists[0].id);
    }
  }, [open, playlists, targetPlaylistId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading) {
        onClose();
      }
    };
    const preventWindowDrop = (e: globalThis.DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('dragover', preventWindowDrop);
    window.addEventListener('drop', preventWindowDrop);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('dragover', preventWindowDrop);
      window.removeEventListener('drop', preventWindowDrop);
    };
  }, [onClose, open, uploading]);

  if (!open) {
    return null;
  }

  const pickFile = (file: File | null) => {
    setError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!isSupportedFile(file.name)) {
      setError('Nieobsługiwany format pliku. Wybierz plik .csv, .m3u, .m3u8 lub .json.');
      return;
    }
    if (file.size === 0) {
      setError('Wybrany plik jest pusty.');
      return;
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      setError('Plik przekracza maksymalny limit 5 MB.');
      return;
    }
    setSelectedFile(file);
    if (!playlistName.trim()) {
      setPlaylistName(derivePlaylistName(file.name));
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    pickFile(file);
    e.target.value = '';
  };

  const handleOpenFilePicker = async () => {
    if (uploading) return;
    const nativePicker = window.sonusDesktop?.pickPlaylistImportFile;
    if (nativePicker) {
      setError(null);
      try {
        const picked = await nativePicker();
        if (!picked) {
          return;
        }
        const copy = new Uint8Array(picked.bytes.byteLength);
        copy.set(picked.bytes);
        const file = new File([copy.buffer], picked.name, {
          type: 'application/octet-stream',
        });
        pickFile(file);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Nie udało się odczytać wybranego pliku.';
        // Electron IPC wraps Error messages with "Error invoking remote method '...': Error: ..."
        const cleaned = msg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
        setError(cleaned);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const file = e.dataTransfer.files?.[0] ?? null;
    pickFile(file);
  };

  const handleStartImport = async (e: FormEvent) => {
    e.preventDefault();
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
      const started = await apiClient.importPlaylistFromFile({
        file: selectedFile,
        fileName: selectedFile.name,
        playlistName: targetMode === 'new' ? playlistName.trim() || undefined : undefined,
        targetPlaylistId: targetMode === 'existing' ? targetPlaylistId : undefined,
        includeSoundCloudFallback: includeSoundCloud,
      });

      const nowIso = new Date().toISOString();
      const initialJob: ImportJobResponse = {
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
      };

      onJobStarted(initialJob);
      setSelectedFile(null);
      setPlaylistName('');
    } catch (err) {
      if (err instanceof SonusApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Nie udało się rozpocząć importu playlisty.');
      }
    } finally {
      setUploading(false);
    }
  };

  const handleManualSearchClick = (item: UnmatchedTrack) => {
    const query = [item.artist, item.title].filter(Boolean).join(' ').trim();
    if (!query) return;
    onClose();
    onSearchManual(query);
  };

  const isRunning = activeJob?.status === 'QUEUED' || activeJob?.status === 'PROCESSING';
  const isCompleted = activeJob?.status === 'COMPLETED';
  const isFailed = activeJob?.status === 'FAILED';

  const progressPercent =
    activeJob && activeJob.totalCount > 0
      ? Math.min(100, Math.round((activeJob.processedCount / activeJob.totalCount) * 100))
      : 0;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Importuj playlistę z pliku"
      onClick={(e) => {
        if (e.target === e.currentTarget && !uploading) {
          onClose();
        }
      }}
    >
      <div
        className="modal-card"
        style={{
          position: 'relative',
          maxWidth: 520,
          width: '92vw',
          alignItems: 'stretch',
          textAlign: 'left',
          maxHeight: '86vh',
          overflowY: 'auto',
        }}
      >
        <button
          type="button"
          className="icon-btn"
          style={{ position: 'absolute', top: 14, right: 14 }}
          aria-label="Zamknij"
          disabled={uploading}
          onClick={onClose}
        >
          <X size={16} />
        </button>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <div
            className="modal-icon-badge"
            style={{ marginBottom: 0, width: 44, height: 44, flexShrink: 0 }}
          >
            {isCompleted ? (
              <CheckCircle2 size={22} color="#6CC070" />
            ) : isFailed ? (
              <AlertCircle size={22} color="#e5645a" />
            ) : isRunning ? (
              <Loader2 size={22} className="spin" />
            ) : (
              <Upload size={22} />
            )}
          </div>
          <div>
            <h3 className="modal-title" style={{ margin: 0, fontSize: 18 }}>
              {isRunning
                ? 'Importowanie playlisty…'
                : isCompleted
                  ? 'Import zakończony'
                  : isFailed
                    ? 'Import nie powiódł się'
                    : 'Importuj playlistę z pliku'}
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              {activeJob
                ? `${activeJob.playlistName} · ${activeJob.sourceFileName}`
                : 'Obsługiwane formaty: CSV (Spotify / Exportify), M3U / M3U8, JSON (do 5 MB, maks. 500 utworów)'}
            </p>
          </div>
        </div>

        {/* STATE 1: LIVE PROGRESS */}
        {activeJob && isRunning && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div
              style={{
                background: 'var(--bg-base)',
                border: '1px solid var(--border-pill)',
                borderRadius: 14,
                padding: 16,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 13,
                  marginBottom: 8,
                }}
              >
                <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                  {activeJob.status === 'QUEUED'
                    ? 'Oczekuje w kolejce…'
                    : 'Dopasowywanie utworów…'}
                </span>
                <span style={{ color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                  {activeJob.processedCount} / {activeJob.totalCount} ({progressPercent}%)
                </span>
              </div>

              <div
                style={{
                  height: 8,
                  borderRadius: 999,
                  background: 'rgba(255, 255, 255, 0.08)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${Math.max(4, progressPercent)}%`,
                    background: 'var(--accent)',
                    borderRadius: 999,
                    transition: 'width 0.35s ease',
                  }}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  gap: 16,
                  marginTop: 10,
                  fontSize: 12,
                  color: 'var(--text-secondary)',
                }}
              >
                <span>
                  Dopasowano: <strong style={{ color: '#6CC070' }}>{activeJob.matchedCount}</strong>
                </span>
                <span>
                  Niedopasowane:{' '}
                  <strong style={{ color: activeJob.unmatchedCount > 0 ? '#e59a5a' : 'inherit' }}>
                    {activeJob.unmatchedCount}
                  </strong>
                </span>
              </div>
            </div>

            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Możesz zamknąć to okno — import będzie działał dalej w tle na serwerze.
            </p>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={onClose}
              >
                Zamknij i pracuj w tle
              </button>
            </div>
          </div>
        )}

        {/* STATE 2: SUMMARY (COMPLETED / FAILED) */}
        {activeJob && (isCompleted || isFailed) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div
              style={{
                background: 'var(--bg-base)',
                border: `1px solid ${isFailed ? 'rgba(229,100,90,0.4)' : 'rgba(108,192,112,0.35)'}`,
                borderRadius: 14,
                padding: 16,
              }}
            >
              {isFailed ? (
                <p style={{ margin: 0, fontSize: 13.5, color: '#e5645a' }}>
                  {activeJob.errorMessage || 'Wystąpił błąd podczas przetwarzania importu.'}
                </p>
              ) : (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                      Zaimportowano {activeJob.matchedCount} z {activeJob.totalCount} utworów
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                      Playlista: <strong>{activeJob.playlistName}</strong>
                    </div>
                  </div>
                  {activeJob.playlistId && (
                    <button
                      type="button"
                      className="btn-primary"
                      style={{
                        width: 'auto',
                        padding: '9px 16px',
                        fontSize: 13,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        flexShrink: 0,
                      }}
                      onClick={() => {
                        const pid = activeJob.playlistId;
                        onClose();
                        if (pid) onOpenPlaylist(pid);
                      }}
                    >
                      <ListMusic size={15} />
                      Otwórz playlistę
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Collapsible unmatched tracks report */}
            {activeJob.unmatchedTracks.length > 0 && (
              <div
                style={{
                  border: '1px solid var(--border-pill)',
                  borderRadius: 14,
                  overflow: 'hidden',
                  background: 'var(--bg-base)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setUnmatchedExpanded((prev) => !prev)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '11px 14px',
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-primary)',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <span>Niedopasowane utwory ({activeJob.unmatchedTracks.length})</span>
                  {unmatchedExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>

                {unmatchedExpanded && (
                  <div
                    style={{
                      maxHeight: 220,
                      overflowY: 'auto',
                      borderTop: '1px solid var(--border-pill)',
                    }}
                  >
                    {activeJob.unmatchedTracks.map((item, idx) => (
                      <div
                        key={`${item.index}-${idx}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '9px 14px',
                          borderBottom:
                            idx < activeJob.unmatchedTracks.length - 1
                              ? '1px solid rgba(255,255,255,0.05)'
                              : 'none',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 600,
                              color: 'var(--text-primary)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {item.title}
                          </div>
                          <div
                            style={{
                              fontSize: 11.5,
                              color: 'var(--text-secondary)',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 6,
                              marginTop: 2,
                            }}
                          >
                            <span
                              style={{
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {item.artist || 'Nieznany wykonawca'}
                            </span>
                            <span>·</span>
                            <span style={{ color: '#e59a5a', flexShrink: 0 }}>
                              {reasonLabel(item.reason)}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          className="btn-secondary"
                          style={{
                            padding: '5px 10px',
                            fontSize: 11.5,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            flexShrink: 0,
                          }}
                          title="Wyszukaj ten utwór ręcznie"
                          onClick={() => handleManualSearchClick(item)}
                        >
                          <Search size={12} />
                          Szukaj
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={onClearActiveJob}
              >
                Importuj inny plik
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ width: 'auto', padding: '9px 18px' }}
                onClick={onClose}
              >
                Zamknij
              </button>
            </div>
          </div>
        )}

        {/* STATE 3: UPLOAD FORM */}
        {!activeJob && (
          <form
            onSubmit={(e) => void handleStartImport(e)}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            {/* Drag & Drop / File Picker */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.m3u,.m3u8,.json"
              style={{ display: 'none' }}
              onChange={handleFileInputChange}
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              onClick={() => void handleOpenFilePicker()}
              style={{
                border: `1.5px dashed ${dragging ? 'var(--accent)' : 'var(--border-pill)'}`,
                background: dragging ? 'rgba(255, 106, 61, 0.08)' : 'var(--bg-base)',
                borderRadius: 14,
                padding: '20px 16px',
                textAlign: 'center',
                cursor: 'pointer',
                transition: 'border-color 0.15s ease, background 0.15s ease',
              }}
            >
              {selectedFile ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    textAlign: 'left',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <FileAudio size={22} color="#FF6A3D" style={{ flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13.5,
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {selectedFile.name}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {formatBytes(selectedFile.size)}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Usuń plik"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedFile(null);
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                  <Upload size={22} color="#8E8A99" />
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                    Przeciągnij plik tutaj lub kliknij, aby wybrać
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    .csv · .m3u · .m3u8 · .json
                  </div>
                </div>
              )}
            </div>

            {/* Target mode toggle */}
            <div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Cel importu
              </div>
              <div className="pill-row">
                <button
                  type="button"
                  className={`pill ${targetMode === 'new' ? 'active' : ''}`}
                  onClick={() => setTargetMode('new')}
                >
                  Utwórz nową playlistę
                </button>
                <button
                  type="button"
                  className={`pill ${targetMode === 'existing' ? 'active' : ''}`}
                  disabled={playlists.length === 0}
                  title={playlists.length === 0 ? 'Nie masz jeszcze żadnych playlist' : undefined}
                  onClick={() => {
                    setTargetMode('existing');
                    if (!targetPlaylistId && playlists.length > 0) {
                      setTargetPlaylistId(playlists[0].id);
                    }
                  }}
                >
                  Dodaj do istniejącej
                </button>
              </div>
            </div>

            {targetMode === 'new' ? (
              <div>
                <label
                  htmlFor="sonus-import-pl-name"
                  style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}
                >
                  Nazwa nowej playlisty
                </label>
                <input
                  id="sonus-import-pl-name"
                  className="input"
                  type="text"
                  placeholder="Domyślnie z nazwy pliku"
                  value={playlistName}
                  maxLength={255}
                  disabled={uploading}
                  onChange={(e) => setPlaylistName(e.target.value)}
                />
              </div>
            ) : (
              <div>
                <label
                  htmlFor="sonus-import-target-pl"
                  style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}
                >
                  Wybierz playlistę docelową
                </label>
                <select
                  id="sonus-import-target-pl"
                  className="input"
                  value={targetPlaylistId}
                  disabled={uploading}
                  onChange={(e) => setTargetPlaylistId(e.target.value)}
                >
                  {playlists.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name} ({pl.trackCount})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* SoundCloud fallback toggle */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                fontSize: 13,
                color: 'var(--text-primary)',
                cursor: 'pointer',
                userSelect: 'none',
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--bg-base)',
                border: '1px solid var(--border-pill)',
              }}
            >
              <input
                type="checkbox"
                checked={includeSoundCloud}
                disabled={uploading}
                onChange={(e) => setIncludeSoundCloud(e.target.checked)}
                style={{ accentColor: '#FF6A3D', width: 16, height: 16 }}
              />
              <span>Szukaj także na SoundCloud, jeśli brak na YouTube</span>
            </label>

            {error && (
              <p style={{ color: '#e5645a', fontSize: 13, margin: 0 }}>{error}</p>
            )}

            <div style={{ display: 'flex', gap: 10, marginTop: 2 }}>
              <button
                type="button"
                className="btn-secondary"
                style={{ flex: 1, justifyContent: 'center' }}
                disabled={uploading}
                onClick={onClose}
              >
                Anuluj
              </button>
              <button
                type="submit"
                className="btn-primary"
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}
                disabled={!selectedFile || uploading}
              >
                {uploading ? <Loader2 size={15} /> : <Upload size={15} />}
                {uploading ? 'Wysyłanie…' : 'Rozpocznij import'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
