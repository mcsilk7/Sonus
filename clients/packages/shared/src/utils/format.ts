import type { SourceProvider } from '../types';

export function formatDurationMs(durationMs: number | null | undefined): string {
  if (!durationMs || durationMs <= 0 || !Number.isFinite(durationMs)) {
    return '0:00';
  }
  const totalSeconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatProviderLabel(provider: SourceProvider): string {
  switch (provider) {
    case 'YOUTUBE':
      return 'YouTube';
    case 'SOUNDCLOUD':
      return 'SoundCloud';
    case 'LOCAL':
      return 'Lokalny';
  }
}
