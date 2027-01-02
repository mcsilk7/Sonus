/**
 * 2D Spatial Navigation + Samsung Tizen TV hardware remote handler.
 * Moves focus between `[data-tv-focusable="true"]` elements with Arrow keys
 * and maps Samsung Tizen remote media keys (Play, Pause, Next, Prev, Return).
 */

export type RemoteMediaAction =
  | 'BACK'
  | 'PLAY'
  | 'PAUSE'
  | 'PLAY_PAUSE'
  | 'NEXT'
  | 'PREV'
  | 'REWIND'
  | 'FAST_FORWARD';

interface TizenInputDevice {
  registerKeyBatch?: (keys: string[]) => void;
}

declare global {
  interface Window {
    tizen?: {
      tvinputdevice?: TizenInputDevice;
    };
  }
}

type Direction = 'up' | 'down' | 'left' | 'right';

function getFocusableElements(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-tv-focusable="true"]')
  ).filter((el) => {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

export function focusPreferredOrFirst(): void {
  const preferred = document.querySelector<HTMLElement>('[data-tv-preferred="true"]');
  if (preferred && !preferred.hasAttribute('disabled')) {
    preferred.focus();
    return;
  }
  const all = getFocusableElements();
  if (all.length > 0) {
    all[0].focus();
  }
}

function findNextFocusable(current: HTMLElement, direction: Direction): HTMLElement | null {
  const candidates = getFocusableElements().filter((el) => el !== current);
  if (candidates.length === 0) {
    return null;
  }

  const from = current.getBoundingClientRect();
  const fromCx = from.left + from.width / 2;
  const fromCy = from.top + from.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    const rect = cand.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    const dx = cx - fromCx;
    const dy = cy - fromCy;

    let primary = 0;
    let secondary = 0;

    if (direction === 'right') {
      if (dx <= 6) continue;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (direction === 'left') {
      if (dx >= -6) continue;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (direction === 'down') {
      if (dy <= 6) continue;
      primary = dy;
      secondary = Math.abs(dx);
    } else {
      if (dy >= -6) continue;
      primary = -dy;
      secondary = Math.abs(dx);
    }

    // Weight secondary-axis deviation heavily so rows/columns feel crisp on a TV D-pad
    const score = primary + secondary * 2.4;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

export function registerTizenMediaKeys(): void {
  try {
    window.tizen?.tvinputdevice?.registerKeyBatch?.([
      'MediaPlay',
      'MediaPause',
      'MediaPlayPause',
      'MediaTrackNext',
      'MediaTrackPrevious',
      'MediaFastForward',
      'MediaRewind',
      'MediaStop',
    ]);
  } catch {
    // Not running inside Tizen packaged runtime — standard browser keys work directly
  }
}

export function installTvKeyNavigation(
  onMediaAction: (action: RemoteMediaAction) => void
): () => void {
  registerTizenMediaKeys();

  const onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
    // Allow typing freely in inputs (e.g. /tv/activate page on mobile/desktop)
    if (tag === 'input' || tag === 'textarea') {
      return;
    }

    const code = e.keyCode;
    const key = e.key;

    // Samsung Tizen hardware remote keycodes + standard browser media keys
    if (code === 10009 || key === 'Escape' || key === 'Backspace' || key === 'BrowserBack') {
      e.preventDefault();
      onMediaAction('BACK');
      return;
    }
    if (code === 415 || key === 'MediaPlay') {
      e.preventDefault();
      onMediaAction('PLAY');
      return;
    }
    if (code === 19 || key === 'MediaPause') {
      e.preventDefault();
      onMediaAction('PAUSE');
      return;
    }
    if (code === 10252 || key === 'MediaPlayPause' || key === ' ') {
      e.preventDefault();
      onMediaAction('PLAY_PAUSE');
      return;
    }
    if (code === 10233 || key === 'MediaTrackNext') {
      e.preventDefault();
      onMediaAction('NEXT');
      return;
    }
    if (code === 10232 || key === 'MediaTrackPrevious') {
      e.preventDefault();
      onMediaAction('PREV');
      return;
    }
    if (code === 417 || key === 'MediaFastForward') {
      e.preventDefault();
      onMediaAction('FAST_FORWARD');
      return;
    }
    if (code === 412 || key === 'MediaRewind') {
      e.preventDefault();
      onMediaAction('REWIND');
      return;
    }

    let dir: Direction | null = null;
    if (key === 'ArrowUp' || code === 38) dir = 'up';
    else if (key === 'ArrowDown' || code === 40) dir = 'down';
    else if (key === 'ArrowLeft' || code === 37) dir = 'left';
    else if (key === 'ArrowRight' || code === 39) dir = 'right';

    if (dir) {
      e.preventDefault();
      const active = document.activeElement as HTMLElement | null;
      if (!active || !active.matches('[data-tv-focusable="true"]')) {
        focusPreferredOrFirst();
        return;
      }
      const next = findNextFocusable(active, dir);
      if (next) {
        next.focus();
        next.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      }
      return;
    }

    if (key === 'Enter' || code === 13) {
      const active = document.activeElement as HTMLElement | null;
      if (active && active.matches('[data-tv-focusable="true"]')) {
        // Native button handles Enter automatically; trigger click for non-button focusables
        if (active.tagName.toLowerCase() !== 'button') {
          e.preventDefault();
          active.click();
        }
      } else {
        e.preventDefault();
        focusPreferredOrFirst();
      }
    }
  };

  window.addEventListener('keydown', onKeyDown);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
  };
}
