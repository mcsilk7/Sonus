import { useEffect, useState } from 'react';
import type { PlaylistSummary, SavedAlbum, SavedArtist } from '@sonus/shared';
import {
  BookmarkCheck,
  Disc3,
  Heart,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { apiClient } from '../lib/sonus';
import { PlaylistCoverCollage } from './PlaylistCoverCollage';
import type { ActiveView } from './Sidebar';

type LibraryTab = 'playlists' | 'artists' | 'albums';

interface LibraryViewProps {
  playlists: PlaylistSummary[];
  likedCount: number;
  likedOverrides: Record<string, boolean>;
  onSelectView: (view: ActiveView) => void;
}

export function LibraryView({
  playlists,
  likedCount,
  onSelectView,
}: LibraryViewProps) {
  const [tab, setTab] = useState<LibraryTab>('playlists');
  const [savedArtists, setSavedArtists] = useState<SavedArtist[]>([]);
  const [savedAlbums, setSavedAlbums] = useState<SavedAlbum[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [artistsRes, albumsRes] = await Promise.all([
          apiClient.listSavedArtists().catch(() => [] as SavedArtist[]),
          apiClient.listSavedAlbums().catch(() => [] as SavedAlbum[]),
        ]);
        if (active) {
          setSavedArtists(artistsRes);
          setSavedAlbums(albumsRes);
        }
      } catch {
        // Ignore gracefully
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const handleUnsaveArtist = async (browseId: string) => {
    setSavedArtists((prev) => prev.filter((a) => a.browseId !== browseId));
    try {
      await apiClient.unsaveArtist(browseId);
    } catch {
      const fresh = await apiClient.listSavedArtists().catch(() => [] as SavedArtist[]);
      setSavedArtists(fresh);
    }
  };

  const handleUnsaveAlbum = async (browseId: string) => {
    setSavedAlbums((prev) => prev.filter((a) => a.browseId !== browseId));
    try {
      await apiClient.unsaveAlbum(browseId);
    } catch {
      const fresh = await apiClient.listSavedAlbums().catch(() => [] as SavedAlbum[]);
      setSavedAlbums(fresh);
    }
  };

  return (
    <>
      <div className="topbar-row">
        <h2 className="page-title">Twoja biblioteka</h2>
        <div className="pill-row">
          <button
            type="button"
            className={`pill ${tab === 'playlists' ? 'active' : ''}`}
            onClick={() => setTab('playlists')}
          >
            Playlisty
          </button>
          <button
            type="button"
            className={`pill ${tab === 'artists' ? 'active' : ''}`}
            onClick={() => setTab('artists')}
          >
            Artyści ({savedArtists.length})
          </button>
          <button
            type="button"
            className={`pill ${tab === 'albums' ? 'active' : ''}`}
            onClick={() => setTab('albums')}
          >
            Albumy ({savedAlbums.length})
          </button>
        </div>
      </div>

      {tab === 'playlists' && (
        <div className="library-list">
          <button
            type="button"
            className="library-row"
            onClick={() => onSelectView({ type: 'likes' })}
          >
            <div className="library-thumb liked">
              <Heart size={19} fill="#FF6A3D" stroke="none" />
            </div>
            <div className="library-row-title">Ulubione utwory</div>
            <div className="library-row-type">Playlista</div>
            <div className="library-row-meta">
              {likedCount} {likedCount === 1 ? 'utwór' : 'utworów'}
            </div>
          </button>

          {playlists.map((pl) => (
            <button
              key={pl.id}
              type="button"
              className="library-row"
              onClick={() => onSelectView({ type: 'playlist', playlistId: pl.id })}
            >
              <div className="library-thumb">
                <PlaylistCoverCollage
                  coverUrl={pl.coverUrl}
                  coverUrls={pl.coverUrls}
                  alt={pl.name}
                  iconSize={18}
                />
              </div>
              <div className="library-row-title">{pl.name}</div>
              <div className="library-row-type">Playlista</div>
              <div className="library-row-meta">
                {pl.trackCount} {pl.trackCount === 1 ? 'utwór' : 'utworów'}
              </div>
            </button>
          ))}

          {playlists.length === 0 && (
            <div className="empty-state" style={{ marginTop: 16 }}>
              <h3>Brak własnych playlist</h3>
              <p>Kliknij przycisk + obok „TWOJE PLAYLISTY” w panelu bocznym, aby utworzyć pierwszą.</p>
            </div>
          )}
        </div>
      )}

      {tab === 'artists' && (
        <div className="library-list">
          {loading ? (
            <div className="empty-state">Ładowanie zapisanych artystów...</div>
          ) : savedArtists.length === 0 ? (
            <div className="empty-state">
              <h3>Brak zapisanych artystów</h3>
              <p>Otwórz profil dowolnego artysty i kliknij „Zapisz artystę”, aby dodać go do biblioteki.</p>
            </div>
          ) : (
            savedArtists.map((artist) => (
              <div
                key={artist.browseId}
                className="library-row"
                style={{ cursor: 'pointer' }}
                onClick={() => onSelectView({ type: 'artist', browseId: artist.browseId })}
              >
                <div className="library-thumb round">
                  {artist.thumbnailUrl ? (
                    <img src={artist.thumbnailUrl} alt={artist.name} />
                  ) : (
                    <UserIcon size={18} />
                  )}
                </div>
                <div className="library-row-title">{artist.name}</div>
                <div
                  className="library-row-type"
                  style={{ display: 'flex', alignItems: 'center', gap: 5 }}
                >
                  <BookmarkCheck size={13} color="#6BA36B" />
                  <span>Artysta</span>
                </div>
                <div
                  className="library-row-meta"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    gap: 10,
                  }}
                >
                  <span>{artist.subscribers ?? 'Zapisano'}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 26, height: 26 }}
                    title="Usuń z zapisanych artystów"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleUnsaveArtist(artist.browseId);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'albums' && (
        <div className="library-list">
          {loading ? (
            <div className="empty-state">Ładowanie zapisanych albumów...</div>
          ) : savedAlbums.length === 0 ? (
            <div className="empty-state">
              <h3>Brak zapisanych albumów</h3>
              <p>Otwórz dowolny album i kliknij „Zapisz album”, aby dodać go do biblioteki.</p>
            </div>
          ) : (
            savedAlbums.map((saved) => (
              <div
                key={saved.browseId}
                className="library-row"
                style={{ cursor: 'pointer' }}
                onClick={() => onSelectView({ type: 'album', browseId: saved.browseId })}
              >
                <div className="library-thumb">
                  {saved.coverUrl ? (
                    <img src={saved.coverUrl} alt={saved.title} />
                  ) : (
                    <Disc3 size={18} />
                  )}
                </div>
                <div className="library-row-title">{saved.title}</div>
                <div
                  className="library-row-type"
                  style={{ display: 'flex', alignItems: 'center', gap: 5 }}
                >
                  <BookmarkCheck size={13} color="#6BA36B" />
                  <span>Album{saved.year ? ` · ${saved.year}` : ''}</span>
                </div>
                <div
                  className="library-row-meta"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    gap: 10,
                  }}
                >
                  <span>{saved.artist}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 26, height: 26 }}
                    title="Usuń z zapisanych albumów"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleUnsaveAlbum(saved.browseId);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </>
  );
}
