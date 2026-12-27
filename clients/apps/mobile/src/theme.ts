export const colors = {
  bgBase: '#14131A',
  bgSurface: '#1B1A22',
  bgElevated: '#201F29',
  bgControl: '#2A2933',
  borderSubtle: '#201F29',
  borderRow: '#1F1E27',
  borderInput: '#2A2933',
  borderPill: '#35333F',

  textPrimary: '#F2F0EA',
  textSecondary: '#C7C3D1',
  textMuted: '#9C98A6',
  textDim: '#8E8A99',
  textSubtle: '#6B6874',

  accent: '#FF6A3D',
  accentSoftText: '#FF9166',
  accentSurface: '#2A2114',
  accentBorder: '#4A3420',

  success: '#6BA36B',
  danger: '#E5645A',
} as const;

export const moodTiles = [
  { label: 'Rock', query: 'Rock', bg: '#3A2416' },
  { label: 'Pop', query: 'Pop', bg: '#243A2C' },
  { label: 'Workout', query: 'Workout', bg: '#2A2440' },
  { label: 'Focus', query: 'Focus', bg: '#1F3A3A' },
  { label: 'Party', query: 'Party', bg: '#3A1F30' },
  { label: 'Chill', query: 'Chill', bg: '#2E2E1F' },
] as const;
