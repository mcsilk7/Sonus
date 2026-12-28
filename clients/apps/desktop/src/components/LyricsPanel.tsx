import { useEffect, useRef, useState } from 'react';
import {
  findActiveLyricIndex,
  type LyricsResponse,
} from '@sonus/shared';
import { Mic2 } from 'lucide-react';
import { apiClient, useOfflineStore } from '../lib/sonus';

interface LyricsPanelProps {
  trackId: string | null;
  positionMs: number;
  onSeek: (positionMs: number) => void;
}

export function LyricsPanel({ trackId, positionMs, onSeek }: LyricsPanelProps) {
  const [lyrics, setLyrics] = useState<LyricsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOnline = useOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useOfflineStore((s) => s.manualOfflineMode);
  const isEffectiveOffline = !isOnline || manualOfflineMode;

  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!trackId) {
      setLyrics(null);
      setError(null);
      return;
    }
    if (isEffectiveOffline) {
      setLyrics(null);
      setError('Teksty piosenek wymagają połączenia z internetem.');
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    void apiClient
      .getTrackLyrics(trackId)
      .then((res) => {
        if (active) {
          setLyrics(res);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Nie udało się pobrać tekstu');
          setLyrics(null);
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
  }, [trackId, isEffectiveOffline]);

  const syncedLines = lyrics?.syncedLyrics ?? [];
  const activeIdx =
    lyrics?.hasTimestamps && syncedLines.length > 0
      ? findActiveLyricIndex(syncedLines, positionMs)
      : -1;

  useEffect(() => {
    if (activeIdx >= 0 && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeIdx]);

  if (!trackId) {
    return (
      <div className="lyrics-empty">
        <Mic2 size={28} />
        <p>Odtwórz utwór, aby zobaczyć tekst piosenki.</p>
      </div>
    );
  }

  if (loading) {
    return <div className="lyrics-empty">Ładowanie tekstu…</div>;
  }

  if (error) {
    return <div className="lyrics-empty">{error}</div>;
  }

  if (!lyrics || !lyrics.found) {
    return (
      <div className="lyrics-empty">
        <Mic2 size={26} />
        <p>Brak dostępnego tekstu dla tego utworu.</p>
      </div>
    );
  }

  if (lyrics.hasTimestamps && syncedLines.length > 0) {
    return (
      <div className="lyrics-scroll">
        {syncedLines.map((line, idx) => {
          const isCurrent = idx === activeIdx;
          const isPast = activeIdx >= 0 && idx < activeIdx;
          return (
            <button
              key={`${line.startTimeMs}-${idx}`}
              ref={isCurrent ? activeLineRef : undefined}
              type="button"
              className={`lyric-line ${isCurrent ? 'active' : isPast ? 'past' : ''}`}
              title="Kliknij, aby przewinąć do tego momentu"
              onClick={() => onSeek(line.startTimeMs)}
            >
              {line.text}
            </button>
          );
        })}
        {lyrics.source && <div className="lyrics-source">{lyrics.source}</div>}
      </div>
    );
  }

  return (
    <div className="lyrics-scroll">
      <pre className="lyrics-plain">{lyrics.plainLyrics}</pre>
      {lyrics.source && <div className="lyrics-source">{lyrics.source}</div>}
    </div>
  );
}
