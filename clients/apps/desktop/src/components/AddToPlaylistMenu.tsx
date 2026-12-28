import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { PlaylistSummary, Track } from '@sonus/shared';
import { Check, FolderPlus, Plus, Search, X } from 'lucide-react';
import { apiClient } from '../lib/sonus';
import { PlaylistCoverCollage } from './PlaylistCoverCollage';

interface AddToPlaylistMenuProps {
  track: Track;
  playlists: PlaylistSummary[];
  onAddToPlaylist: (playlistId: string, trackId: string) => void | Promise<void>;
}

interface PopoverCoords {
  top?: number;
  bottom?: number;
  right: number;
}

export function AddToPlaylistMenu({
  track,
  playlists,
  onAddToPlaylist,
}: AddToPlaylistMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const updatePosition = () => {
    const btn = triggerRef.current;
    if (!btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const right = Math.max(12, window.innerWidth - rect.right);
    if (spaceBelow < 310 && rect.top > 240) {
      setCoords({ bottom: window.innerHeight - rect.top + 8, right });
    } else {
      setCoords({ top: rect.bottom + 8, right });
    }
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    updatePosition();

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const handleScrollOrResize = () => updatePosition();

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open]);

  const handleToggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setFilter('');
    setError(null);
    setCreating(false);
    setNewName('');
    updatePosition();
    setOpen(true);
  };

  const handleSelectPlaylist = async (playlistId: string) => {
    setError(null);
    try {
      await onAddToPlaylist(playlistId, track.id);
      setAddedIds((prev) => ({ ...prev, [playlistId]: true }));
      window.setTimeout(() => {
        setOpen(false);
      }, 420);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się dodać utworu');
    }
  };

  const handleCreateAndAdd = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await apiClient.createPlaylist({
        name: trimmed,
        isPublic: false,
      });
      await apiClient.addTrackToPlaylist(created.id, track.id);
      setAddedIds((prev) => ({ ...prev, [created.id]: true }));
      window.dispatchEvent(new CustomEvent('sonus:playlists-changed'));
      setNewName('');
      setCreating(false);
      window.setTimeout(() => {
        setOpen(false);
      }, 360);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się utworzyć playlisty');
    } finally {
      setSubmitting(false);
    }
  };

  const trimmedFilter = filter.trim().toLowerCase();
  const visiblePlaylists = trimmedFilter
    ? playlists.filter((pl) => pl.name.toLowerCase().includes(trimmedFilter))
    : playlists;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`icon-btn ${open ? 'active' : ''}`}
        title="Dodaj do playlisty"
        aria-label="Dodaj do playlisty"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          handleToggle();
        }}
      >
        <FolderPlus size={15} />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            className="playlist-popover"
            style={{
              top: coords.top,
              bottom: coords.bottom,
              right: coords.right,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="playlist-popover-header">
              <div className="playlist-popover-heading">
                <span className="playlist-popover-title">Dodaj do playlisty</span>
                <span className="playlist-popover-track" title={track.title}>
                  {track.title}
                </span>
              </div>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 24, height: 24 }}
                onClick={() => setOpen(false)}
                aria-label="Zamknij"
              >
                <X size={14} />
              </button>
            </div>

            {playlists.length > 4 && (
              <div className="playlist-popover-search">
                <Search size={13} color="#8E8A99" />
                <input
                  type="text"
                  placeholder="Filtruj playlisty…"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </div>
            )}

            {error && <div className="playlist-popover-error">{error}</div>}

            <div className="playlist-popover-list">
              {visiblePlaylists.length === 0 ? (
                <div className="playlist-popover-empty">
                  {playlists.length === 0
                    ? 'Nie masz jeszcze playlist'
                    : 'Brak pasujących playlist'}
                </div>
              ) : (
                visiblePlaylists.map((pl) => {
                  const wasAdded = Boolean(addedIds[pl.id]);
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      className={`playlist-popover-item ${wasAdded ? 'added' : ''}`}
                      onClick={() => void handleSelectPlaylist(pl.id)}
                    >
                      <div className="playlist-popover-thumb">
                        <PlaylistCoverCollage
                          coverUrl={pl.coverUrl}
                          coverUrls={pl.coverUrls}
                          alt={pl.name}
                          iconSize={14}
                        />
                      </div>
                      <div className="playlist-popover-meta">
                        <span className="playlist-popover-name">{pl.name}</span>
                        <span className="playlist-popover-count">
                          {pl.trackCount} {pl.trackCount === 1 ? 'utwór' : 'utworów'}
                        </span>
                      </div>
                      {wasAdded ? (
                        <span className="playlist-popover-check">
                          <Check size={14} />
                        </span>
                      ) : (
                        <span className="playlist-popover-plus">
                          <Plus size={14} />
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="playlist-popover-footer">
              {creating ? (
                <form className="playlist-popover-create-form" onSubmit={handleCreateAndAdd}>
                  <input
                    type="text"
                    placeholder="Nazwa nowej playlisty"
                    value={newName}
                    autoFocus
                    onChange={(e) => setNewName(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="playlist-popover-create-submit"
                    disabled={submitting || !newName.trim()}
                  >
                    {submitting ? '…' : 'Dodaj'}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  className="playlist-popover-new-btn"
                  onClick={() => setCreating(true)}
                >
                  <Plus size={14} />
                  <span>Nowa playlista</span>
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
