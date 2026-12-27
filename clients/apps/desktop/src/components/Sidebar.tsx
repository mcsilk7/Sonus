import { useState, type FormEvent } from 'react';
import type { PlaylistSummary, User } from '@sonus/shared';
import { Clock, Heart, ListMusic, LogOut, Music2, Plus, Search } from 'lucide-react';

export type ActiveView =
  | { type: 'search' }
  | { type: 'likes' }
  | { type: 'history' }
  | { type: 'playlist'; playlistId: string };

interface SidebarProps {
  user: User;
  activeView: ActiveView;
  playlists: PlaylistSummary[];
  onSelectView: (view: ActiveView) => void;
  onCreatePlaylist: (name: string, description: string) => Promise<void>;
  onLogout: () => Promise<void>;
}

export function Sidebar({
  user,
  activeView,
  playlists,
  onSelectView,
  onCreatePlaylist,
  onLogout,
}: SidebarProps) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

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

  return (
    <aside className="sidebar">
      <div className="sidebar-logo">
        <div className="brand-mark">
          <Music2 size={20} />
        </div>
        <span>Sonus</span>
      </div>

      <nav className="nav-section">
        <button
          type="button"
          className={`nav-item ${activeView.type === 'search' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'search' })}
        >
          <span className="nav-item-left">
            <Search size={17} />
            <span className="nav-item-label">Wyszukaj</span>
          </span>
        </button>

        <button
          type="button"
          className={`nav-item ${activeView.type === 'likes' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'likes' })}
        >
          <span className="nav-item-left">
            <Heart size={17} />
            <span className="nav-item-label">Polubione</span>
          </span>
        </button>

        <button
          type="button"
          className={`nav-item ${activeView.type === 'history' ? 'active' : ''}`}
          onClick={() => onSelectView({ type: 'history' })}
        >
          <span className="nav-item-left">
            <Clock size={17} />
            <span className="nav-item-label">Historia odsłuchań</span>
          </span>
        </button>
      </nav>

      <div className="playlist-header-row">
        <span>Playlisty</span>
        <button
          type="button"
          className="icon-btn"
          title="Nowa playlista"
          onClick={() => setCreating((prev) => !prev)}
        >
          <Plus size={16} />
        </button>
      </div>

      {creating && (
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
              onClick={() => setCreating(false)}
              disabled={saving}
            >
              Anuluj
            </button>
            <button type="submit" className="btn-secondary" disabled={saving}>
              {saving ? 'Tworzenie...' : 'Utwórz'}
            </button>
          </div>
        </form>
      )}

      <div className="playlists-scroll">
        {playlists.length === 0 ? (
          <div style={{ padding: '8px', fontSize: 12, color: 'var(--text-muted)' }}>
            Brak playlist. Kliknij +, aby dodać pierwszą.
          </div>
        ) : (
          playlists.map((pl) => {
            const isSelected = activeView.type === 'playlist' && activeView.playlistId === pl.id;
            return (
              <button
                key={pl.id}
                type="button"
                className={`nav-item ${isSelected ? 'active' : ''}`}
                onClick={() => onSelectView({ type: 'playlist', playlistId: pl.id })}
              >
                <span className="nav-item-left">
                  <ListMusic size={16} />
                  <span className="nav-item-label">{pl.name}</span>
                </span>
                <span className="count-pill">{pl.trackCount}</span>
              </button>
            );
          })
        )}
      </div>

      <div className="sidebar-footer">
        <div className="user-badge">
          <div className="user-badge-name">{user.username}</div>
          <div className="user-badge-email">{user.email}</div>
        </div>
        <button
          type="button"
          className="icon-btn"
          title="Wyloguj"
          onClick={() => void onLogout()}
        >
          <LogOut size={16} />
        </button>
      </div>
    </aside>
  );
}
