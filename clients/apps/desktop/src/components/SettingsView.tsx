import { useEffect, useState } from 'react';
import { formatBytes } from '@sonus/shared';
import {
  CloudOff,
  HardDrive,
  Minimize2,
  RefreshCw,
  Trash2,
  Tv,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useOfflineStore } from '../lib/sonus';

interface SettingsViewProps {
  isSonusConnectActive: boolean;
  onNotify: (message: string) => void;
  onOpenLinkTv?: () => void;
}

export function SettingsView({
  isSonusConnectActive,
  onNotify,
  onOpenLinkTv,
}: SettingsViewProps) {
  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);
  const storageUsage = useOfflineStore((s) => s.storageUsage);
  const pendingHistoryEvents = useOfflineStore((s) => s.pendingHistoryEvents);
  const isSyncingHistory = useOfflineStore((s) => s.isSyncingHistory);
  const lastSyncedAt = useOfflineStore((s) => s.lastSyncedAt);
  const setManualOfflineMode = useOfflineStore((s) => s.setManualOfflineMode);
  const syncPendingHistory = useOfflineStore((s) => s.syncPendingHistory);
  const clearAllDownloads = useOfflineStore((s) => s.clearAllDownloads);
  const refreshStorageUsage = useOfflineStore((s) => s.refreshStorageUsage);

  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [minimizeToTray, setMinimizeToTray] = useState<boolean | null>(null);

  useEffect(() => {
    void refreshStorageUsage();
  }, [refreshStorageUsage]);

  useEffect(() => {
    const getPrefs = window.sonusDesktop?.prefs?.get;
    if (!getPrefs) {
      return;
    }
    let active = true;
    void getPrefs()
      .then((prefs) => {
        if (active) {
          setMinimizeToTray(Boolean(prefs.minimizeToTrayOnClose));
        }
      })
      .catch(() => {
        // Ignore if running outside Electron
      });
    return () => {
      active = false;
    };
  }, []);

  const handleToggleMinimizeToTray = async () => {
    const updatePrefs = window.sonusDesktop?.prefs?.update;
    if (!updatePrefs || minimizeToTray === null) {
      return;
    }
    const next = !minimizeToTray;
    setMinimizeToTray(next);
    try {
      const saved = await updatePrefs({ minimizeToTrayOnClose: next });
      setMinimizeToTray(saved.minimizeToTrayOnClose);
      onNotify(
        saved.minimizeToTrayOnClose
          ? 'Zamykanie okna będzie minimalizować Sonus do zasobnika systemowego'
          : 'Zamykanie okna będzie całkowicie wyłączać aplikację'
      );
    } catch {
      setMinimizeToTray(!next);
      onNotify('Nie udało się zapisać ustawienia zasobnika');
    }
  };

  const isEffectiveOffline = !isOnline || manualOfflineMode;

  const handleToggleOffline = async () => {
    const next = !manualOfflineMode;
    if (next && isSonusConnectActive) {
      onNotify(
        'Tryb Offline jest niedostępny, gdy aktywne jest połączenie Sonus Connect lub odtwarzanie na TV. Najpierw rozłącz urządzenie.'
      );
      return;
    }
    await setManualOfflineMode(next);
    onNotify(
      next
        ? 'Włączono Tryb Offline — odtwarzane będą tylko pobrane utwory'
        : 'Wyłączono Tryb Offline — przywrócono tryb online'
    );
  };

  const handleSyncNow = async () => {
    if (isEffectiveOffline) {
      onNotify('Wyłącz Tryb Offline i połącz się z internetem, aby zsynchronizować historię.');
      return;
    }
    const count = await syncPendingHistory();
    if (count > 0) {
      onNotify(`Zsynchronizowano ${count} odsłuchań offline z systemem rekomendacji AI`);
    } else {
      onNotify('Brak zaległych odsłuchań do synchronizacji');
    }
  };

  const handleClearAll = async () => {
    setClearing(true);
    try {
      await clearAllDownloads();
      setConfirmClear(false);
      onNotify('Usunięto wszystkie pobrane pliki offline z dysku');
    } finally {
      setClearing(false);
    }
  };

  const audioRatio =
    storageUsage.totalBytes > 0
      ? Math.round((storageUsage.audioBytes / storageUsage.totalBytes) * 100)
      : 0;

  return (
    <div className="settings-page">
      <div className="page-header">
        <h2 className="page-title">Ustawienia</h2>
        <p className="page-subtitle">
          Sonus TV, Tryb Offline, pamięć lokalna oraz synchronizacja historii AI
        </p>
      </div>

      {/* Sonus TV Pairing Card */}
      {onOpenLinkTv && (
        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">
                <Tv size={16} />
                <span>Połącz telewizor (Sonus TV)</span>
              </div>
              <p className="settings-row-desc">
                Zaloguj aplikację Sonus na telewizorze bez wpisywania hasła pilotem — wpisz
                6-znakowy kod wyświetlony na ekranie TV lub wklej link z kodu QR.
              </p>
            </div>
            <button
              type="button"
              className="btn-primary"
              style={{ width: 'auto', padding: '9px 18px', whiteSpace: 'nowrap' }}
              disabled={isEffectiveOffline}
              onClick={onOpenLinkTv}
            >
              Połącz telewizor
            </button>
          </div>
        </div>
      )}

      {/* System Tray / Minimize on Close Card (Electron Desktop) */}
      {minimizeToTray !== null && (
        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">
                <Minimize2 size={16} />
                <span>Minimalizuj do zasobnika przy zamykaniu</span>
              </div>
              <p className="settings-row-desc">
                Po kliknięciu przycisku zamknięcia okna (X) aplikacja schowa się do zasobnika
                systemowego i będzie dalej odtwarzać muzykę w tle.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={minimizeToTray}
              className={`switch-track ${minimizeToTray ? 'on' : ''}`}
              onClick={() => void handleToggleMinimizeToTray()}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>
      )}

      {/* Offline Mode Card */}
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-info">
            <div className="settings-row-title">
              {manualOfflineMode ? <CloudOff size={16} /> : <Wifi size={16} />}
              <span>Tryb Offline</span>
            </div>
            <p className="settings-row-desc">
              Odtwarzaj wyłącznie pobrane utwory i playlisty bez łączenia się z backendem. Odsłuchania
              zostaną zsynchronizowane po powrocie online.
            </p>
            {isSonusConnectActive && (
              <p className="settings-warning">
                Tryb Offline jest niedostępny, gdy aktywne jest Sonus Connect (połączony telefon lub
                telewizor). Rozłącz zdalne urządzenie, aby przejść w tryb offline.
              </p>
            )}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={manualOfflineMode}
            disabled={isSonusConnectActive && !manualOfflineMode}
            className={`switch-track ${manualOfflineMode ? 'on' : ''}`}
            onClick={() => void handleToggleOffline()}
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="settings-status-strip">
          <span className={`status-pill ${isOnline ? 'online' : 'offline'}`}>
            {isOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
            {isOnline ? 'Sieć dostępna' : 'Brak połączenia z siecią'}
          </span>
          <span className="settings-status-note">
            Aktywny tryb: <strong>{isEffectiveOffline ? 'Offline' : 'Online'}</strong>
          </span>
        </div>
      </div>

      {/* Offline History Sync Card */}
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-info">
            <div className="settings-row-title">
              <RefreshCw size={16} />
              <span>Synchronizacja historii odsłuchań (AI)</span>
            </div>
            <p className="settings-row-desc">
              Oczekujące wpisy offline: <strong>{pendingHistoryEvents.length}</strong>
              {lastSyncedAt
                ? ` · Ostatnia synchronizacja: ${new Date(lastSyncedAt).toLocaleTimeString('pl-PL')}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary"
            disabled={isSyncingHistory || isEffectiveOffline || pendingHistoryEvents.length === 0}
            onClick={() => void handleSyncNow()}
          >
            <RefreshCw size={14} />
            {isSyncingHistory ? 'Synchronizacja…' : 'Synchronizuj teraz'}
          </button>
        </div>
      </div>

      {/* Disk Usage & Clear Downloads Card */}
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-info">
            <div className="settings-row-title">
              <HardDrive size={16} />
              <span>Pamięć lokalna (Pobrane)</span>
            </div>
            <p className="settings-row-desc">
              Zajęte miejsce: <strong>{formatBytes(storageUsage.totalBytes)}</strong> (
              {storageUsage.trackCount}{' '}
              {storageUsage.trackCount === 1 ? 'utwór' : 'utworów'})
            </p>
          </div>

          {!confirmClear ? (
            <button
              type="button"
              className="btn-danger"
              disabled={storageUsage.trackCount === 0 && storageUsage.totalBytes === 0}
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={14} /> Wyczyść pobrane
            </button>
          ) : (
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn-secondary"
                disabled={clearing}
                onClick={() => setConfirmClear(false)}
              >
                Anuluj
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={clearing}
                onClick={() => void handleClearAll()}
              >
                {clearing ? 'Usuwanie…' : 'Potwierdź usunięcie'}
              </button>
            </div>
          )}
        </div>

        <div className="storage-breakdown">
          <div className="storage-bar">
            <div className="storage-bar-audio" style={{ width: `${audioRatio}%` }} />
          </div>
          <div className="storage-legend">
            <span>
              <span className="legend-dot audio" /> Audio: {formatBytes(storageUsage.audioBytes)}
            </span>
            <span>
              <span className="legend-dot covers" /> Okładki: {formatBytes(storageUsage.coverBytes)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
