import { useMemo, useState, type FormEvent } from 'react';
import type { PlaylistSummary, Track, User } from '@sonus/shared';
import {
  Clock,
  CloudOff,
  Compass,
  Disc3,
  Download,
  Home,
  LogOut,
  Music,
  Plus,
  Search,
  Settings,
  Upload,
} from 'lucide-react';
import { useOfflineStore, usePlayerStore } from '../lib/sonus';

export type ActiveView =
  | { type: 'home' }
  | { type: 'explore' }
  | { type: 'player'; tab?: 'queue' | 'lyrics' }
  | { type: 'search'; initialQuery?: string }
  | { type: 'artist'; browseId: string }
  | { type: 'album'; browseId: string }
  | { type: 'explore-playlist'; playlistId: string; titleHint?: string }
  | { type: 'library' }
  | { type: 'downloads' }
  | { type: 'settings' }
  | { type: 'profile' }
  | { type: 'likes' }
  | { type: 'history' }
  | { type: 'playlist'; playlistId: string }
  | { type: 'collection'; kind: 'album' | 'artist' | 'catalog'; title: string; subtitle: string; tracks: Track[] };

interface SidebarProps {
  user: User;
  activeView: ActiveView;
  playlists: PlaylistSummary[];
  isSonusConnectActive: boolean;
  onSelectView: (view: ActiveView) => void;
  onCreatePlaylist: (name: string, description: string) => Promise<void>;
  onOpenImportModal: () => void;
  onToggleOfflineMode: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export function Sidebar({
  user,
  activeView,
  playlists,
  isSonusConnectActive,
  onSelectView,
  onCreatePlaylist,
  onOpenImportModal,
  onToggleOfflineMode,
  onLogout,
}: SidebarProps) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);
  const downloadedTracks = useOfflineStore((s) => s.downloadedTracks);
  const downloadedPlaylists = useOfflineStore((s) => s.downloadedPlaylists);
  const downloadQueue = useOfflineStore((s) => s.downloadQueue);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  const isEffectiveOffline = !isOnline || manualOfflineMode;
  const downloadedCount = Object.keys(downloadedTracks).length;
  const activeDownloadsCount = Object.values(downloadQueue).filter(
    (t) => t.status === 'queued' || t.status === 'downloading'
  ).length;

  const displayedPlaylists = useMemo<PlaylistSummary[]>(() => {
    if (playlists.length > 0 && !isEffectiveOffline) {
      return playlists;
    }
    const merged = new Map<string, PlaylistSummary>();
    for (const pl of playlists) {
      merged.set(pl.id, pl);
    }
    for (const saved of Object.values(downloadedPlaylists)) {
      if (!merged.has(saved.id)) {
        merged.set(saved.id, {
          id: saved.id,
          ownerId: saved.ownerId,
          ownerUsername: saved.ownerUsername,
          name: saved.name,
          description: saved.description,
          coverUrl: saved.coverUrl,
          isPublic: saved.isPublic,
          trackCount: saved.trackIds.length,
          createdAt: saved.downloadedAt,
          updatedAt: saved.downloadedAt,
        });
      }
    }
    return Array.from(merged.values());
  }, [playlists, downloadedPlaylists, isEffectiveOffline]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      return;
    }
    setSaving(true);
    try {
      await onCreatePlaylist(name.trim(), description.trim());
      setName('');
      setDescription('');
      setCreating(false);
    } finally {
      setSaving(false);
    }
  };

  const initials = (user.username || user.email || 'S').slice(0, 1).toUpperCase();

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <img
          src="./logo-dark.svg"
          alt="Sonus"
          style={{ width: 28, height: 28, borderRadius: 8, display: 'block' }}
        />
        <span className="sidebar-brand-title">Sonus</span>
      </div>

      <nav className="nav-section">
        <button
          type="button"
          className={`nav-item ${activeView.type === 'home' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'home' })}
        >
          <span className="nav-item-left">
            <Home size={17} />
            <span className="nav-item-label">Start</span>
          </span>
        </button>

        <button
          type="button"
          className={`nav-item ${activeView.type === 'explore' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'explore' })}
        >
          <span className="nav-item-left">
            <Compass size={17} />
            <span className="nav-item-label">Odkrywaj</span>
          </span>
        </button>

        <button
          type="button"
          className={`nav-item ${activeView.type === 'player' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'player' })}
        >
          <span className="nav-item-left">
            <Disc3 size={17} />
            <span className="nav-item-label">Odtwarzacz</span>
          </span>
          {isPlaying && <span className="connect-live-dot" />}
        </button>

        <button
          type="button"
          className={`nav-item ${activeView.type === 'search' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'search' })}
        >
          <span className="nav-item-left">
            <Search size={17} />
            <span className="nav-item-label">Szukaj</span>
          </span>
        </button>

        <button
          type="button"
          className={`nav-item ${
            activeView.type === 'library' || activeView.type === 'collection' ? 'active' : ''
          }`}
          onClick={() => onSelectView({ type: 'library' })}
        >
          <span className="nav-item-left">
            <Music size={17} />
            <span className="nav-item-label">Biblioteka</span>
          </span>
        </button>

        <button
          type="button"
          className={`nav-item ${activeView.type === 'downloads' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'downloads' })}
        >
          <span className="nav-item-left">
            <Download size={17} />
            <span className="nav-item-label">Pobrane</span>
          </span>
          {(activeDownloadsCount > 0 || downloadedCount > 0) && (
            <span
              className={`nav-count-badge ${activeDownloadsCount > 0 ? 'downloading' : ''}`}
            >
              {activeDownloadsCount > 0 ? `↓${activeDownloadsCount}` : downloadedCount}
            </span>
          )}
        </button>

        <button
          type="button"
          className={`nav-item ${activeView.type === 'history' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'history' })}
        >
          <span className="nav-item-left">
            <Clock size={17} />
            <span className="nav-item-label">Historia</span>
          </span>
        </button>

        <button
          type="button"
          className={`nav-item ${activeView.type === 'settings' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'settings' })}
        >
          <span className="nav-item-left">
            <Settings size={17} />
            <span className="nav-item-label">Ustawienia</span>
          </span>
        </button>
      </nav>

      <div className="sidebar-divider" />

      <div className="sidebar-section-header">
        <span className="sidebar-section-label">TWOJE PLAYLISTY</span>
        {!isEffectiveOffline && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 26, height: 26 }}
              title="Importuj playlistę z pliku"
              onClick={onOpenImportModal}
            >
              <Upload size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 26, height: 26 }}
              title="Nowa playlista"
              onClick={() => setCreating((prev) => !prev)}
            >
              <Plus size={15} />
            </button>
          </div>
        )}
      </div>

      {creating && !isEffectiveOffline && (
        <form className="new-playlist-form" onSubmit={handleCreate}>
          <input
            className="input"
            type="text"
            placeholder="Nazwa playlisty"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <input
            className="input"
            type="text"
            placeholder="Opis (opcjonalnie)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="new-playlist-actions">
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '6px 10px', fontSize: 12 }}
              onClick={() => setCreating(false)}
              disabled={saving}
            >
              Anuluj
            </button>
            <button
              type="submit"
              className="btn-primary"
              style={{ width: 'auto', padding: '6px 12px', fontSize: 12, borderRadius: 999 }}
              disabled={saving}
            >
              {saving ? 'Tworzenie...' : 'Utwórz'}
            </button>
          </div>
        </form>
      )}

      <div className="playlists-scroll">
        {displayedPlaylists.map((pl) => {
          const isSelected = activeView.type === 'playlist' && activeView.playlistId === pl.id;
          return (
            <button
              key={pl.id}
              type="button"
              className={`nav-item ${isSelected ? 'active' : ''}`}
              onClick={() => onSelectView({ type: 'playlist', playlistId: pl.id })}
            >
              <span className="nav-item-label">{pl.name}</span>
            </button>
          );
        })}

        <button
          type="button"
          className={`nav-item ${activeView.type === 'likes' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'likes' })}
        >
          <span className="nav-item-label">Ulubione utwory</span>
        </button>
      </div>

      {/* Compact Offline Mode Switch */}
      <button
        type="button"
        className={`sidebar-offline-toggle ${manualOfflineMode ? 'active' : ''}`}
        title={
          isSonusConnectActive && !manualOfflineMode
            ? 'Niedostępne, gdy aktywne jest Sonus Connect'
            : 'Przełącz Tryb Offline'
        }
        onClick={() => void onToggleOfflineMode()}
      >
        <CloudOff size={14} />
        <span>{manualOfflineMode ? 'Tryb Offline: Wł.' : 'Tryb Offline'}</span>
      </button>

      <div className="sidebar-footer">
        <button
          type="button"
          className={`sidebar-user sidebar-user-btn ${
            activeView.type === 'profile' ? 'active' : ''
          }`}
          title="Otwórz profil użytkownika"
          onClick={() => onSelectView({ type: 'profile' })}
        >
          <div className="user-avatar-sm">{initials}</div>
          <div className="user-badge">
            <div className="user-badge-name">{user.username}</div>
            <div className="user-badge-email">{user.email}</div>
          </div>
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Wyloguj się"
          style={{ color: 'var(--danger)' }}
          onClick={() => void onLogout()}
        >
          <LogOut size={16} />
        </button>
      </div>
    </aside>
  );
}
