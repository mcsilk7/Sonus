import { useEffect, useMemo, useState } from 'react';
import type { PlaylistSummary, Track } from '@sonus/shared';
import { Disc3, Heart, Music, User as UserIcon } from 'lucide-react';
import { apiClient } from '../lib/sonus';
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
  likedOverrides,
  onSelectView,
}: LibraryViewProps) {
  const [tab, setTab] = useState<LibraryTab>('playlists');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const res = await apiClient.listTracks(undefined, 0, 100);
        if (active) {
          setTracks(res.items);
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

  const hydratedTracks = useMemo(
    () =>
      tracks.map((t) => ({
        ...t,
        liked: likedOverrides[t.id] ?? t.liked,
      })),
    [tracks, likedOverrides]
  );

  const artists = useMemo(() => {
    const map = new Map<string, Track[]>();
    for (const track of hydratedTracks) {
      const key = track.artist || 'Nieznany artysta';
      const arr = map.get(key) ?? [];
      arr.push(track);
      map.set(key, arr);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [hydratedTracks]);

  const albums = useMemo(() => {
    const map = new Map<string, { artist: string; coverUrl: string | null; tracks: Track[] }>();
    for (const track of hydratedTracks) {
      const albumTitle = track.album?.trim() || `${track.artist} — Single`;
      const existing = map.get(albumTitle);
      if (existing) {
        existing.tracks.push(track);
      } else {
        map.set(albumTitle, {
          artist: track.artist,
          coverUrl: track.coverUrl,
          tracks: [track],
        });
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1].tracks.length - a[1].tracks.length);
  }, [hydratedTracks]);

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
            Artyści
          </button>
          <button
            type="button"
            className={`pill ${tab === 'albums' ? 'active' : ''}`}
            onClick={() => setTab('albums')}
          >
            Albumy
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
                {pl.coverUrl ? <img src={pl.coverUrl} alt={pl.name} /> : <Music size={18} />}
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
            <div className="empty-state">Ładowanie artystów...</div>
          ) : artists.length === 0 ? (
            <div className="empty-state">
              <h3>Brak artystów w bibliotece</h3>
              <p>Wyszukaj i odtwórz utwory, aby pojawili się tutaj Twoi artyści.</p>
            </div>
          ) : (
            artists.map(([artistName, artistTracks]) => {
              const cover = artistTracks.find((t) => t.coverUrl)?.coverUrl;
              return (
                <button
                  key={artistName}
                  type="button"
                  className="library-row"
                  onClick={() =>
                    onSelectView({
                      type: 'collection',
                      kind: 'artist',
                      title: artistName,
                      subtitle: `Artysta · ${artistTracks.length} ${artistTracks.length === 1 ? 'utwór' : 'utworów'}`,
                      tracks: artistTracks,
                    })
                  }
                >
                  <div className="library-thumb round">
                    {cover ? <img src={cover} alt={artistName} /> : <UserIcon size={18} />}
                  </div>
                  <div className="library-row-title">{artistName}</div>
                  <div className="library-row-type">Artysta</div>
                  <div className="library-row-meta">
                    {artistTracks.length} {artistTracks.length === 1 ? 'utwór' : 'utworów'}
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}

      {tab === 'albums' && (
        <div className="library-list">
          {loading ? (
            <div className="empty-state">Ładowanie albumów...</div>
          ) : albums.length === 0 ? (
            <div className="empty-state">
              <h3>Brak albumów w bibliotece</h3>
              <p>Utwory zaimportowane lub wyszukane z metadanymi albumu pojawią się w tym widoku.</p>
            </div>
          ) : (
            albums.map(([albumName, data]) => (
              <button
                key={albumName}
                type="button"
                className="library-row"
                onClick={() =>
                  onSelectView({
                    type: 'collection',
                    kind: 'album',
                    title: albumName,
                    subtitle: `${data.artist} · ${data.tracks.length} ${data.tracks.length === 1 ? 'utwór' : 'utworów'}`,
                    tracks: data.tracks,
                  })
                }
              >
                <div className="library-thumb">
                  {data.coverUrl ? (
                    <img src={data.coverUrl} alt={albumName} />
                  ) : (
                    <Disc3 size={18} />
                  )}
                </div>
                <div className="library-row-title">{albumName}</div>
                <div className="library-row-type">Album</div>
                <div className="library-row-meta">{data.artist}</div>
              </button>
            ))
          )}
        </div>
      )}
    </>
  );
}
