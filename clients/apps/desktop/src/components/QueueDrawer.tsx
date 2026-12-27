import { formatDurationMs } from '@sonus/shared';
import { Trash2, X } from 'lucide-react';
import { usePlayerStore } from '../lib/sonus';

interface QueueDrawerProps {
  onClose: () => void;
}

export function QueueDrawer({ onClose }: QueueDrawerProps) {
  const queue = usePlayerStore((s) => s.queue);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const playIndex = usePlayerStore((s) => s.playIndex);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const clearQueue = usePlayerStore((s) => s.clearQueue);

  return (
    <aside className="queue-drawer">
      <div className="queue-header">
        <h3>Kolejka ({queue.length})</h3>
        <div style={{ display: 'flex', gap: 4 }}>
          {queue.length > 0 && (
            <button
              type="button"
              className="icon-btn"
              title="Wyczyść kolejkę"
              onClick={clearQueue}
            >
              <Trash2 size={15} />
            </button>
          )}
          <button type="button" className="icon-btn" title="Zamknij" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
      </div>

      {queue.length === 0 ? (
        <div className="empty-state" style={{ padding: '24px 12px' }}>
          <p>Kolejka jest pusta. Odtwórz utwór lub kliknij +, aby dodać go do kolejki.</p>
        </div>
      ) : (
        <div className="queue-list">
          {queue.map((track, idx) => {
            const isCurrent = idx === currentIndex;
            return (
              <div key={`${track.id}-${idx}`} className={`queue-item ${isCurrent ? 'current' : ''}`}>
                <button
                  type="button"
                  className="queue-item-main"
                  onClick={() => void playIndex(idx, true)}
                >
                  <div className="track-title" style={{ fontSize: 13 }}>
                    {track.title}
                  </div>
                  <div className="track-artist" style={{ fontSize: 11 }}>
                    {track.artist} · {formatDurationMs(track.durationMs)}
                  </div>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="Usuń z kolejki"
                  onClick={() => removeFromQueue(idx)}
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
