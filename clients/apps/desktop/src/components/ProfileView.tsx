import { useEffect, useMemo, useState } from 'react';
import {
  formatBytes,
  formatDurationMs,
  type ListeningHistoryItem,
  type PlaylistSummary,
  type Track,
  type User,
} from '@sonus/shared';
import {
  Calendar,
  Clock,
  Download,
  Heart,
  ListMusic,
  LogOut,
  Music,
  Play,
  Settings,
} from 'lucide-react';
import { apiClient, useOfflineStore, usePlayerStore } from '../lib/sonus';
import type { ActiveView } from './Sidebar';

interface ProfileViewProps {
  user: User;
  playlists: PlaylistSummary[];
  likedCount: number;
  onSelectView: (view: ActiveView) => void;
  onLogout: () => Promise<void>;
}

export function ProfileView({
  user,
  playlists,
  likedCount,
  onSelectView,
  onLogout,
}: ProfileViewProps) {
  const [historyItems, setHistoryItems] = useState<ListeningHistoryItem[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [likedTracks, setLikedTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);

  const playTrack = usePlayerStore((s) => s.playTrack);
  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);
  const downloadedTracks = useOfflineStore((s) => s.downloadedTracks);
  const storageUsage = useOfflineStore((s) => s.storageUsage);

  const isEffectiveOffline = !isOnline || manualOfflineMode;

  useEffect(() => {
    let active = true;
    if (isEffectiveOffline) {
      setLoading(false);
      return;
    }

    setLoading(true);
    void Promise.all([
      apiClient.listHistory(0, 40).catch(() => null),
      apiClient.listLikes(0, 40).catch(() => null),
    ]).then(([histRes, likesRes]) => {
      if (!active) {
        return;
      }
      if (histRes) {
        setHistoryItems(histRes.items);
        setHistoryTotal(histRes.totalElements);
      }
      if (likesRes) {
        setLikedTracks(likesRes.items.map((item) => item.track));
      }
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [isEffectiveOffline]);

  const topArtists = useMemo(() => {
    const counts = new Map<string, { count: number; tracks: Track[] }>();
    const addTrack = (track: Track, weight: number) => {
      const artist = track.artist?.trim();
      if (!artist) {
        return;
      }
      const existing = counts.get(artist);
      if (existing) {
        existing.count += weight;
        if (!existing.tracks.some((t) => t.id === track.id)) {
          existing.tracks.push(track);
        }
      } else {
        counts.set(artist, { count: weight, tracks: [track] });
      }
    };

    for (const h of historyItems) {
      addTrack(h.track, h.completed ? 2 : 1);
    }
    for (const t of likedTracks) {
      addTrack(t, 2);
    }
    if (counts.size === 0) {
      for (const rec of Object.values(downloadedTracks)) {
        addTrack(rec.track, 1);
      }
    }

    return Array.from(counts.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 8)
      .map(([name, info]) => ({ name, tracks: info.tracks }));
  }, [historyItems, likedTracks, downloadedTracks]);

  const recentUniqueTracks = useMemo(() => {
    const seen = new Set<string>();
    const list: Track[] = [];
    for (const h of historyItems) {
      if (!seen.has(h.track.id)) {
        seen.add(h.track.id);
        list.push(h.track);
      }
      if (list.length >= 6) {
        break;
      }
    }
    return list;
  }, [historyItems]);

  const initials = (user.username || user.email || 'S').slice(0, 1).toUpperCase();
  const downloadedCount = Object.keys(downloadedTracks).length;
  const memberSince = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString('pl-PL', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : null;

  return (
    <div className="profile-page">
      {/* Profile Hero */}
      <div className="profile-hero">
        <div className="profile-avatar-xl">{initials}</div>
        <div className="profile-hero-meta">
          <div className="detail-kicker">
            Profil użytkownika · {isEffectiveOffline ? 'Tryb Offline' : 'Online'}
          </div>
          <h1 className="profile-name">{user.username}</h1>
          <p className="profile-email">{user.email}</p>
          {memberSince && (
            <div className="profile-joined">
              <Calendar size={13} />
              <span>W Sonus od {memberSince}</span>
            </div>
          )}
        </div>

        <div className="profile-hero-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onSelectView({ type: 'settings' })}
          >
            <Settings size={15} /> Ustawienia
          </button>
          <button
            type="button"
            className="btn-danger"
            onClick={() => void onLogout()}
          >
            <LogOut size={15} /> Wyloguj się
          </button>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="profile-stats-grid">
        <button
          type="button"
          className="profile-stat-card"
          onClick={() => onSelectView({ type: 'likes' })}
        >
          <div className="profile-stat-icon liked">
            <Heart size={18} />
          </div>
          <div className="profile-stat-val">{likedCount}</div>
          <div className="profile-stat-label">Ulubione utwory</div>
        </button>

        <button
          type="button"
          className="profile-stat-card"
          onClick={() => onSelectView({ type: 'library' })}
        >
          <div className="profile-stat-icon">
            <ListMusic size={18} />
          </div>
          <div className="profile-stat-val">{playlists.length}</div>
          <div className="profile-stat-label">Playlisty</div>
        </button>

        <button
          type="button"
          className="profile-stat-card"
          onClick={() => onSelectView({ type: 'history' })}
        >
          <div className="profile-stat-icon">
            <Clock size={18} />
          </div>
          <div className="profile-stat-val">{historyTotal}</div>
          <div className="profile-stat-label">Odsłuchania</div>
        </button>

        <button
          type="button"
          className="profile-stat-card"
          onClick={() => onSelectView({ type: 'downloads' })}
        >
          <div className="profile-stat-icon">
            <Download size={18} />
          </div>
          <div className="profile-stat-val">{downloadedCount}</div>
          <div className="profile-stat-label">
            Pobrane ({formatBytes(storageUsage.totalBytes)})
          </div>
        </button>
      </div>

      {/* Top Artists */}
      <section className="profile-section">
        <h2 className="section-title">Twoi ulubieni artyści</h2>
        {loading ? (
          <div className="empty-state" style={{ padding: '20px 0' }}>
            Ładowanie statystyk…
          </div>
        ) : topArtists.length === 0 ? (
          <p className="profile-empty-note">
            Posłuchaj lub polub kilka utworów, aby zobaczyć swoich ulubionych artystów.
          </p>
        ) : (
          <div className="profile-artists-grid">
            {topArtists.map((artist) => {
              const firstTrack = artist.tracks[0];
              const cover = firstTrack
                ? (downloadedTracks[firstTrack.id]?.localCoverUri ?? firstTrack.coverUrl)
                : null;
              return (
                <button
                  key={artist.name}
                  type="button"
                  className="profile-artist-card"
                  onClick={() =>
                    onSelectView({
                      type: 'collection',
                      kind: 'artist',
                      title: artist.name,
                      subtitle: `Artysta · ${artist.tracks.length} ${
                        artist.tracks.length === 1 ? 'utwór' : 'utworów'
                      }`,
                      tracks: artist.tracks,
                    })
                  }
                >
                  <div className="profile-artist-avatar">
                    {cover ? (
                      <img src={cover} alt={artist.name} />
                    ) : (
                      <span>{artist.name.slice(0, 1).toUpperCase()}</span>
                    )}
                  </div>
                  <div className="profile-artist-name">{artist.name}</div>
                  <div className="profile-artist-sub">
                    {artist.tracks.length}{' '}
                    {artist.tracks.length === 1 ? 'utwór' : 'utworów'}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Recently Played */}
      {recentUniqueTracks.length > 0 && (
        <section className="profile-section">
          <div className="section-header-row">
            <h2 className="section-title">Ostatnio odtwarzane</h2>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '6px 12px', fontSize: 12 }}
              onClick={() => onSelectView({ type: 'history' })}
            >
              Pełna historia
            </button>
          </div>
          <div className="profile-recent-list">
            {recentUniqueTracks.map((track) => {
              const cover = downloadedTracks[track.id]?.localCoverUri ?? track.coverUrl;
              return (
                <button
                  key={track.id}
                  type="button"
                  className="profile-recent-row"
                  onClick={() => void playTrack(track, recentUniqueTracks)}
                >
                  <div className="profile-recent-thumb">
                    {cover ? <img src={cover} alt={track.title} /> : <Music size={16} />}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="track-title" style={{ fontSize: 13 }}>
                      {track.title}
                    </div>
                    <div className="track-artist" style={{ fontSize: 12 }}>
                      {track.artist}
                    </div>
                  </div>
                  <span className="time-label">{formatDurationMs(track.durationMs)}</span>
                  <span className="profile-recent-play">
                    <Play size={14} fill="currentColor" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
