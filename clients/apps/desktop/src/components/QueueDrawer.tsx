import { useEffect, useState } from 'react';
import type { ListeningHistoryItem } from '@sonus/shared';
import { Music, Sparkles, Trash2, X } from 'lucide-react';
import { apiClient, usePlayerStore } from '../lib/sonus';

interface QueueDrawerProps {
  onClose: () => void;
}

export function QueueDrawer({ onClose }: QueueDrawerProps) {
  const [tab, setTab] = useState<'queue' | 'recent'>('queue');
  const [recent, setRecent] = useState<ListeningHistoryItem[]>([]);

  const queue = usePlayerStore((s) => s.queue);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const autoplayEnabled = usePlayerStore((s) => s.autoplayEnabled);
  const autoplayStartIndex = usePlayerStore((s) => s.autoplayStartIndex);
  const isFetchingAutoplay = usePlayerStore((s) => s.isFetchingAutoplay);
  const playIndex = usePlayerStore((s) => s.playIndex);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const clearQueue = usePlayerStore((s) => s.clearQueue);
  const toggleAutoplay = usePlayerStore((s) => s.toggleAutoplay);

  useEffect(() => {
    if (tab !== 'recent') {
      return;
    }
    let active = true;
    void apiClient
      .listHistory(0, 15)
      .then((res) => {
        if (active) {
          setRecent(res.items);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [tab]);

  const upNext = queue
    .map((track, idx) => ({ track, idx }))
    .filter(({ idx }) => idx > currentIndex);

  return (
    <aside className="queue-drawer">
      <div className="queue-tabs">
        <button
          type="button"
          className={`queue-tab ${tab === 'queue' ? 'active' : ''}`}
          onClick={() => setTab('queue')}
        >
          Kolejka
        </button>
        <button
          type="button"
          className={`queue-tab ${tab === 'recent' ? 'active' : ''}`}
          onClick={() => setTab('recent')}
        >
          Ostatnie
        </button>
      </div>

      {tab === 'queue' ? (
        <>
          <div className="queue-section-row">
            <span className="queue-section-label">TERAZ ODTWARZANE</span>
            <div style={{ display: 'flex', gap: 4 }}>
              {queue.length > 0 && (
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 26, height: 26 }}
                  title="Wyczyść kolejkę"
                  onClick={clearQueue}
                >
                  <Trash2 size={14} />
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                style={{ width: 26, height: 26 }}
                title="Zamknij panel"
                onClick={onClose}
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {currentTrack ? (
            <div className="queue-item current">
              {currentTrack.coverUrl ? (
                <img
                  className="queue-cover-now"
                  src={currentTrack.coverUrl}
                  alt={currentTrack.title}
                />
              ) : (
                <div className="queue-cover-now">
                  <Music size={17} />
                </div>
              )}
              <div className="queue-item-main">
                <div className="track-title" style={{ fontSize: 13 }}>
                  {currentTrack.title}
                </div>
                <div className="track-artist" style={{ fontSize: 12 }}>
                  {currentTrack.artist}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Nic nie jest odtwarzane</div>
          )}

          <div className="queue-section-label">DALEJ</div>

          <div className="queue-list">
            {upNext.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-subtle)' }}>
                Brak kolejnych utworów w kolejce.
              </div>
            ) : (
              upNext.map(({ track, idx }) => (
                <div key={`${track.id}-${idx}`}>
                  {autoplayStartIndex !== null && idx === autoplayStartIndex && (
                    <div
                      className="queue-section-label"
                      style={{
                        color: '#FF9166',
                        marginTop: 8,
                        marginBottom: 4,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                      }}
                    >
                      <Sparkles size={12} /> POLECANE (AUTOPLAY)
                    </div>
                  )}
                  <div className="queue-item">
                    {track.coverUrl ? (
                      <img className="queue-cover-sm" src={track.coverUrl} alt={track.title} />
                    ) : (
                      <div className="queue-cover-sm">
                        <Music size={15} />
                      </div>
                    )}
                    <button
                      type="button"
                      className="queue-item-main"
                      onClick={() => void playIndex(idx, true)}
                    >
                      <div className="track-title" style={{ fontSize: 13 }}>
                        {track.title}
                      </div>
                      <div className="track-artist" style={{ fontSize: 12 }}>
                        {track.artist}
                      </div>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      title="Usuń z kolejki"
                      onClick={() => removeFromQueue(idx)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="queue-autoplay-box">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={14} color={autoplayEnabled ? '#FF6A3D' : '#6B6874'} />
              <span style={{ fontSize: 12, fontWeight: 600 }}>Autoplay AI</span>
            </div>
            <button
              type="button"
              className={`autoplay-pill ${autoplayEnabled ? 'active' : ''}`}
              onClick={toggleAutoplay}
            >
              {isFetchingAutoplay ? 'Dobieram…' : autoplayEnabled ? 'Włączony' : 'Wyłączony'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="queue-section-row">
            <span className="queue-section-label">OSTATNIO ODTWARZANE</span>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 26, height: 26 }}
              title="Zamknij panel"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
          <div className="queue-list">
            {recent.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-subtle)' }}>
                Brak ostatnich odsłuchań.
              </div>
            ) : (
              recent.map((item) => (
                <div key={item.id} className="queue-item">
                  {item.track.coverUrl ? (
                    <img
                      className="queue-cover-sm"
                      src={item.track.coverUrl}
                      alt={item.track.title}
                    />
                  ) : (
                    <div className="queue-cover-sm">
                      <Music size={15} />
                    </div>
                  )}
                  <button
                    type="button"
                    className="queue-item-main"
                    onClick={() =>
                      void playTrack(
                        item.track,
                        recent.map((r) => r.track)
                      )
                    }
                  >
                    <div className="track-title" style={{ fontSize: 13 }}>
                      {item.track.title}
                    </div>
                    <div className="track-artist" style={{ fontSize: 12 }}>
                      {item.track.artist}
                    </div>
                  </button>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </aside>
  );
}
