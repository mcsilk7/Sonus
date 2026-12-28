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

export function formatRecommendationReason(reason: string): string {
  switch (reason) {
    case 'VECTOR_SIMILARITY':
      return 'Dopasowane AI';
    case 'YTMUSIC_DISCOVERY':
      return 'Odkrycie';
    case 'FORGOTTEN_FAVORITE':
      return 'Zapomniany hit';
    case 'COLD_START_POPULAR':
      return 'Popularne';
    case 'COLD_START_DISCOVERY':
      return 'Na czasie';
    case 'SESSION_AUTOPLAY':
      return 'Autoplay AI';
    default:
      return 'Dla Ciebie';
  }
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0 || !Number.isFinite(bytes)) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const decimals = unitIndex === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}
