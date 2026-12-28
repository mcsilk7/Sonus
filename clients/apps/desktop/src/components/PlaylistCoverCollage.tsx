import { Music } from 'lucide-react';

interface PlaylistCoverCollageProps {
  coverUrl?: string | null;
  coverUrls?: (string | null | undefined)[];
  alt: string;
  iconSize?: number;
}

/**
 * Renders a Spotify-style 2x2 collage built from up to 4 unique track covers in a playlist.
 * Falls back gracefully to a custom coverUrl (if set), single cover, or music glyph.
 */
export function PlaylistCoverCollage({
  coverUrl,
  coverUrls,
  alt,
  iconSize = 24,
}: PlaylistCoverCollageProps) {
  const unique: string[] = [];
  if (coverUrls) {
    for (const raw of coverUrls) {
      const cleaned = raw?.trim();
      if (cleaned && !unique.includes(cleaned)) {
        unique.push(cleaned);
        if (unique.length >= 4) {
          break;
        }
      }
    }
  }

  // Prefer explicit custom playlist cover when present; otherwise use collage of track covers
  if (coverUrl && coverUrl.trim()) {
    return <img src={coverUrl.trim()} alt={alt} loading="lazy" />;
  }

  if (unique.length >= 2) {
    // Fill 4 slots cleanly even when playlist has 2 or 3 unique covers
    const tiles =
      unique.length >= 4
        ? unique.slice(0, 4)
        : unique.length === 3
          ? [unique[0], unique[1], unique[2], unique[0]]
          : [unique[0], unique[1], unique[1], unique[0]];

    return (
      <div className="collage-grid" aria-label={alt}>
        {tiles.map((src, idx) => (
          <img key={`${src}-${idx}`} src={src} alt="" loading="lazy" />
        ))}
      </div>
    );
  }

  if (unique.length === 1) {
    return <img src={unique[0]} alt={alt} loading="lazy" />;
  }

  return <Music size={iconSize} />;
}
