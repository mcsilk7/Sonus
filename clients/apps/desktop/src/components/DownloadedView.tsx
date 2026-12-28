import { useMemo } from 'react';
import {
  formatBytes,
  type PlaylistSummary,
  type Track,
} from '@sonus/shared';
import {
  Download,
  HardDrive,
  Music,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useOfflineStore, usePlayerStore } from '../lib/sonus';
import type { ActiveView } from './Sidebar';
import { TrackRow } from './TrackRow';

interface DownloadedViewProps {
  playlists: PlaylistSummary[];
  onSelectView: (view: ActiveView) => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
}

export function DownloadedView({
  playlists,
  onSelectView,
  onToggleLike,
  onAddToPlaylist,
}: DownloadedViewProps) {
  const downloadedTracks = useOfflineStore((s) => s.downloadedTracks);
  const downloadedPlaylists = useOfflineStore((s) => s.downloadedPlaylists);
  const downloadQueue = useOfflineStore((s) => s.downloadQueue);
  const storageUsage = useOfflineStore((s) => s.storageUsage);
  const downloadTrack = useOfflineStore((s) => s.downloadTrack);
  const cancelDownload = useOfflineStore((s) => s.cancelDownload);
  const removeDownloadedPlaylist = useOfflineStore((s) => s.removeDownloadedPlaylist);

  const playQueue = usePlayerStore((s) => s.playQueue);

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
    <>
      <div className="detail-hero">
        <div className="detail-cover liked">
          <Download size={44} />
        </div>
        <div>
          <div className="detail-kicker">Biblioteka Offline</div>
          <h2 className="detail-title">Pobrane utwory</h2>
          <p className="detail-meta">
            {tracks.length} {tracks.length === 1 ? 'utwór' : 'utworów'} ·{' '}
            {savedPlaylists.length} playlist ·{' '}
            <HardDrive size={12} style={{ verticalAlign: 'middle', marginRight: 3 }} />
            {formatBytes(storageUsage.totalBytes)}
          </p>
        </div>
      </div>

      <div className="detail-actions">
        <button
          type="button"
          className="circle-play-lg"
          disabled={tracks.length === 0}
          title="Odtwórz wszystkie pobrane"
          onClick={() => void playQueue(tracks, 0)}
        >
          <Play size={18} fill="currentColor" />
        </button>

        <button
          type="button"
          className="btn-secondary"
          onClick={() => onSelectView({ type: 'settings' })}
        >
          <HardDrive size={15} /> Zarządzaj pamięcią
        </button>
      </div>

      {/* Active download queue (max 2 concurrent) */}
      {activeTasks.length > 0 && (
        <section className="offline-section">
          <h3 className="section-title">Kolejka pobierania ({activeTasks.length})</h3>
          <div className="offline-queue-list">
            {activeTasks.map((task) => (
              <div key={task.trackId} className="offline-queue-row">
                <div className="offline-queue-meta">
                  <div className="track-title" style={{ fontSize: 13 }}>
                    {task.track.title}
                  </div>
                  <div className="track-artist" style={{ fontSize: 12 }}>
                    {task.track.artist} ·{' '}
                    {task.status === 'queued'
                      ? 'W kolejce…'
                      : task.status === 'downloading'
                        ? `Pobieranie ${task.progress}%${
                            task.totalBytes
                              ? ` (${formatBytes(task.bytesDownloaded)} / ${formatBytes(task.totalBytes)})`
                              : ''
                          }`
                        : `Błąd: ${task.error ?? 'nieznany błąd'}`}
                  </div>
                  {task.status === 'downloading' && (
                    <div className="offline-progress-track">
                      <div
                        className="offline-progress-fill"
                        style={{ width: `${task.progress}%` }}
                      />
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6 }}>
                  {task.status === 'failed' && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="Spróbuj ponownie"
                      onClick={() => void downloadTrack(task.track)}
                    >
                      <RefreshCw size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    title="Anuluj / usuń"
                    onClick={() => void cancelDownload(task.trackId)}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Downloaded playlists */}
      {savedPlaylists.length > 0 && (
        <section className="offline-section">
          <h3 className="section-title">Pobrane playlisty</h3>
          <div className="offline-playlist-grid">
            {savedPlaylists.map((pl) => {
              const readyTracks = pl.trackIds
                .map((tid) => downloadedTracks[tid]?.track)
                .filter((t): t is Track => Boolean(t));
              const localCover = pl.trackIds
                .map((tid) => downloadedTracks[tid]?.localCoverUri)
                .find(Boolean);
              const img = localCover ?? pl.coverUrl;

              return (
                <div key={pl.id} className="offline-playlist-card">
                  <button
                    type="button"
                    className="offline-playlist-main"
                    onClick={() => onSelectView({ type: 'playlist', playlistId: pl.id })}
                  >
                    <div className="offline-playlist-thumb">
                      {img ? <img src={img} alt={pl.name} /> : <Music size={20} />}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="track-title" style={{ fontSize: 13 }}>
                        {pl.name}
                      </div>
                      <div className="track-artist" style={{ fontSize: 11 }}>
                        {readyTracks.length}/{pl.trackIds.length} utworów gotowych offline
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Usuń pobraną playlistę z dysku"
                    onClick={() => void removeDownloadedPlaylist(pl.id, true)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Downloaded tracks */}
      {tracks.length === 0 ? (
        <div className="empty-state">
          <h3>Brak pobranych utworów</h3>
          <p>
            Kliknij ikonę pobierania przy dowolnym utworze lub przycisk „Pobierz playlistę”, aby
            słuchać muzyki bez internetu.
          </p>
        </div>
      ) : (
        <div className="track-table">
          <div className="track-table-header">
            <span>#</span>
            <span />
            <span>TYTUŁ</span>
            <span />
            <span style={{ textAlign: 'right' }}>CZAS</span>
          </div>
          {trackRecords.map((rec, idx) => (
            <TrackRow
              key={rec.track.id}
              track={rec.track}
              index={idx}
              playlists={playlists}
              extraBadge={
                rec.fileSizeBytes > 0
                  ? { label: formatBytes(rec.fileSizeBytes), className: 'badge-cached' }
                  : null
              }
              onPlay={() => void playQueue(tracks, idx)}
              onToggleLike={(t) => void onToggleLike(t)}
              onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
            />
          ))}
        </div>
      )}
    </>
  );
}
