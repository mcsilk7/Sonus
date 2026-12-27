import type { PlaylistSummary, Track } from '@sonus/shared';
import { ArrowLeft, Disc3, Music, Play, Shuffle, User as UserIcon } from 'lucide-react';
import { usePlayerStore } from '../lib/sonus';
import { TrackRow } from './TrackRow';

interface CollectionViewProps {
  kind: 'album' | 'artist' | 'catalog';
  title: string;
  subtitle: string;
  tracks: Track[];
  playlists: PlaylistSummary[];
  likedOverrides: Record<string, boolean>;
  onBack: () => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
}

export function CollectionView({
  kind,
  title,
  subtitle,
  tracks,
  playlists,
  likedOverrides,
  onBack,
  onToggleLike,
  onAddToPlaylist,
}: CollectionViewProps) {
  const playQueue = usePlayerStore((s) => s.playQueue);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const shuffle = usePlayerStore((s) => s.shuffle);

  const hydrated = tracks.map((t) => ({
    ...t,
    liked: likedOverrides[t.id] ?? t.liked,
  }));

  const coverUrl = hydrated.find((t) => t.coverUrl)?.coverUrl;
  const kicker = kind === 'album' ? 'Album' : kind === 'artist' ? 'Artysta' : 'Dla Ciebie';

  return (
    <>
      <div>
        <button type="button" className="btn-secondary" onClick={onBack}>
          <ArrowLeft size={15} /> Wróć
        </button>
      </div>

      <div className="detail-hero">
        <div className={`detail-cover ${kind === 'artist' ? 'round' : ''}`}>
          {coverUrl ? (
            <img src={coverUrl} alt={title} />
          ) : kind === 'artist' ? (
            <UserIcon size={44} />
          ) : kind === 'album' ? (
            <Disc3 size={44} />
          ) : (
            <Music size={44} />
          )}
        </div>
        <div>
          <div className="detail-kicker">{kicker}</div>
          <h2 className="detail-title">{title}</h2>
          <p className="detail-meta">{subtitle}</p>
        </div>
      </div>

      <div className="detail-actions">
        <button
          type="button"
          className="circle-play-lg"
          disabled={hydrated.length === 0}
          title="Odtwórz wszystko"
          onClick={() => void playQueue(hydrated, 0)}
        >
          <Play size={18} fill="currentColor" />
        </button>

        <button
          type="button"
          className={`icon-btn ${shuffle ? 'active' : ''}`}
          title="Odtwarzanie losowe"
          onClick={() => {
            if (!shuffle) {
              toggleShuffle();
            }
            if (hydrated.length > 0) {
              const rand = Math.floor(Math.random() * hydrated.length);
              void playQueue(hydrated, rand);
            }
          }}
        >
          <Shuffle size={19} />
        </button>
      </div>

      {hydrated.length === 0 ? (
        <div className="empty-state">
          <h3>Brak utworów</h3>
          <p>Ta kolekcja nie zawiera jeszcze żadnych utworów.</p>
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
          {hydrated.map((track, idx) => (
            <TrackRow
              key={track.id}
              track={track}
              index={idx}
              playlists={playlists}
              onPlay={() => void playQueue(hydrated, idx)}
              onToggleLike={(t) => void onToggleLike(t)}
              onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
            />
          ))}
        </div>
      )}
    </>
  );
}
