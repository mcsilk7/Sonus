import { useEffect, useState } from 'react';
import {
  unwrapEnrichedTrack,
  type ArtistDetailResponse,
  type PlaylistSummary,
  type Track,
} from '@sonus/shared';
import { ArrowLeft, BookmarkCheck, BookmarkPlus, Disc, Music, Play, Shuffle, Users } from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';
import type { ActiveView } from './Sidebar';
import { TrackRow } from './TrackRow';

interface ArtistViewProps {
  browseId: string;
  playlists: PlaylistSummary[];
  likedOverrides: Record<string, boolean>;
  onSelectView: (view: ActiveView) => void;
  onToggleLike: (track: Track) => Promise<void>;
  onAddToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  onNotify?: (message: string) => void;
}

export function ArtistView({
  browseId,
  playlists,
  likedOverrides,
  onSelectView,
  onToggleLike,
  onAddToPlaylist,
  onNotify,
}: ArtistViewProps) {
  const [artist, setArtist] = useState<ArtistDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandBio, setExpandBio] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [savingArtist, setSavingArtist] = useState(false);

  const playQueue = usePlayerStore((s) => s.playQueue);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setExpandBio(false);
    void apiClient
      .getArtist(browseId)
      .then((res) => {
        if (active) {
          setArtist(res);
          setIsSaved(Boolean(res.saved));
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Nie udało się załadować artysty');
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [browseId]);

  const handleToggleSaveArtist = async () => {
    if (!artist || savingArtist) {
      return;
    }
    setSavingArtist(true);
    try {
      if (isSaved) {
        await apiClient.unsaveArtist(artist.browseId);
        setIsSaved(false);
        onNotify?.(`Usunięto artystę „${artist.name}” z zapisanych`);
      } else {
        await apiClient.saveArtist(artist.browseId);
        setIsSaved(true);
        onNotify?.(`Zapisano artystę „${artist.name}” w Twojej bibliotece`);
      }
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Nie udało się zaktualizować zapisu artysty'
      );
    } finally {
      setSavingArtist(false);
    }
  };

  if (loading) {
    return (
      <div className="rich-page">
        <div className="skeleton-hero" />
        <div className="skeleton-line" style={{ width: '35%' }} />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
      </div>
    );
  }

  if (error || !artist) {
    return (
      <div>
        <button
          type="button"
          className="btn-secondary"
          style={{ marginBottom: 14 }}
          onClick={() => onSelectView({ type: 'explore' })}
        >
          <ArrowLeft size={15} /> Wróć
        </button>
        <div className="alert-error">{error ?? 'Nie znaleziono artysty'}</div>
      </div>
    );
  }

  const sourceTracks =
    artist.topTracks && artist.topTracks.length > 0 ? artist.topTracks : artist.topSongs;
  const topTracks: Track[] = sourceTracks.map((item) => {
    const base = unwrapEnrichedTrack(item);
    return {
      ...base,
      liked: likedOverrides[base.id] ?? base.liked,
    };
  });

  return (
    <div className="rich-page">
      <div className="artist-banner-hero">
        {artist.bannerUrl && (
          <img className="artist-banner-bg" src={artist.bannerUrl} alt={artist.name} />
        )}
        <div className="artist-banner-overlay" />
        <div className="artist-banner-content">
          <button
            type="button"
            className="btn-secondary"
            style={{ alignSelf: 'flex-start', padding: '6px 12px', fontSize: 12 }}
            onClick={() => onSelectView({ type: 'explore' })}
          >
            <ArrowLeft size={14} /> Odkrywaj
          </button>
          <div>
            <div className="detail-kicker">Artysta</div>
            <h1 className="artist-hero-name">{artist.name}</h1>
            {artist.subscribers && (
              <div className="artist-hero-subs">
                <Users size={13} /> {artist.subscribers}
              </div>
            )}
          </div>
          <div className="detail-actions">
            <button
              type="button"
              className="btn-primary"
              style={{ width: 'auto', padding: '10px 20px', borderRadius: 999 }}
              disabled={topTracks.length === 0}
              onClick={() => void playQueue(topTracks, 0)}
            >
              <Play size={16} fill="currentColor" /> Odtwórz popularne
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={savingArtist}
              onClick={() => void handleToggleSaveArtist()}
            >
              {isSaved ? (
                <>
                  <BookmarkCheck size={15} color="#6BA36B" /> Zapisano w bibliotece
                </>
              ) : (
                <>
                  <BookmarkPlus size={15} /> {savingArtist ? 'Zapisywanie…' : 'Zapisz artystę'}
                </>
              )}
            </button>
            <button
              type="button"
              className={`icon-btn ${shuffle ? 'active' : ''}`}
              disabled={topTracks.length === 0}
              title="Odtwarzaj losowo"
              onClick={() => {
                if (!shuffle) {
                  toggleShuffle();
                }
                if (topTracks.length > 0) {
                  void playQueue(topTracks, Math.floor(Math.random() * topTracks.length));
                }
              }}
            >
              <Shuffle size={19} />
            </button>
          </div>
        </div>
      </div>

      {artist.description && (
        <div className="artist-bio-card">
          <p className={expandBio ? 'artist-bio-text expanded' : 'artist-bio-text'}>
            {artist.description}
          </p>
          {artist.description.length > 220 && (
            <button
              type="button"
              className="link-inline"
              onClick={() => setExpandBio((prev) => !prev)}
            >
              {expandBio ? 'Pokaż mniej' : 'Czytaj więcej'}
            </button>
          )}
        </div>
      )}

      {/* Top Songs */}
      {topTracks.length > 0 && (
        <section className="section-block">
          <h2 className="section-title">Popularne utwory</h2>
          <div className="track-table">
            <div className="track-table-header">
              <span>#</span>
              <span />
              <span>TYTUŁ</span>
              <span />
              <span style={{ textAlign: 'right' }}>CZAS</span>
            </div>
            {topTracks.map((track, idx) => (
              <TrackRow
                key={track.id}
                track={track}
                index={idx}
                playlists={playlists}
                onPlay={() => void playQueue(topTracks, idx)}
                onToggleLike={(t) => void onToggleLike(t)}
                onAddToPlaylist={(pid, tid) => void onAddToPlaylist(pid, tid)}
                onOpenAlbum={
                  track.albumBrowseId
                    ? () => onSelectView({ type: 'album', browseId: track.albumBrowseId! })
                    : undefined
                }
              />
            ))}
          </div>
        </section>
      )}

      {/* Albums */}
      {artist.albums.length > 0 && (
        <section className="section-block">
          <h2 className="section-title">Albumy</h2>
          <div className="horizontal-carousel">
            {artist.albums.map((alb) => (
              <button
                key={alb.browseId}
                type="button"
                className="explore-media-card carousel-card"
                onClick={() => onSelectView({ type: 'album', browseId: alb.browseId })}
              >
                <div className="explore-media-thumb">
                  {alb.thumbnailUrl ? (
                    <img src={alb.thumbnailUrl} alt={alb.title} loading="lazy" />
                  ) : (
                    <Disc size={32} />
                  )}
                </div>
                <div className="explore-media-title">{alb.title}</div>
                <div className="explore-media-sub">
                  {alb.year ? `${alb.year} · ` : ''}Album
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Singles */}
      {artist.singles.length > 0 && (
        <section className="section-block">
          <h2 className="section-title">Single i EP</h2>
          <div className="horizontal-carousel">
            {artist.singles.map((single) => (
              <button
                key={single.browseId}
                type="button"
                className="explore-media-card carousel-card"
                onClick={() => onSelectView({ type: 'album', browseId: single.browseId })}
              >
                <div className="explore-media-thumb">
                  {single.thumbnailUrl ? (
                    <img src={single.thumbnailUrl} alt={single.title} loading="lazy" />
                  ) : (
                    <Music size={32} />
                  )}
                </div>
                <div className="explore-media-title">{single.title}</div>
                <div className="explore-media-sub">
                  {single.year ? `${single.year} · ` : ''}Singiel
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Related Artists */}
      {artist.relatedArtists.length > 0 && (
        <section className="section-block">
          <h2 className="section-title">Podobni artyści</h2>
          <div className="profile-artists-grid">
            {artist.relatedArtists.map((rel) => (
              <button
                key={rel.browseId}
                type="button"
                className="profile-artist-card"
                onClick={() => onSelectView({ type: 'artist', browseId: rel.browseId })}
              >
                <div className="profile-artist-avatar">
                  {rel.thumbnailUrl ? (
                    <img src={rel.thumbnailUrl} alt={rel.name} loading="lazy" />
                  ) : (
                    <span>{rel.name.slice(0, 1).toUpperCase()}</span>
                  )}
                </div>
                <div className="profile-artist-name">{rel.name}</div>
                {rel.subscribers && (
                  <div className="profile-artist-sub">{rel.subscribers}</div>
                )}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
