export type SourceProvider = 'YOUTUBE' | 'SOUNDCLOUD' | 'LOCAL';

export type PlaybackMode = 'PRESIGNED_URL' | 'PROXY_STREAM';

export type RepeatMode = 'OFF' | 'ALL' | 'ONE';

export interface User {
  id: string;
  email: string;
  username: string;
  createdAt: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface AuthResponse extends AuthTokens {
  tokenType: string;
  expiresInMs: number;
  user: User;
}

export interface RegisterRequest {
  email: string;
  username: string;
  password: string;
}

export interface LoginRequest {
  identifier: string;
  password: string;
}

export interface Track {
  id: string;
  sourceProvider: SourceProvider;
  externalId: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number;
  coverUrl: string | null;
  sourceUrl: string | null;
  cached: boolean;
  liked: boolean;
  createdAt: string;
}

export interface SearchResponse {
  query: string;
  results: Track[];
  providerErrors: Record<string, string>;
}

export interface PlaybackResponse {
  trackId: string;
  mode: PlaybackMode;
  streamUrl: string;
  mimeType: string | null;
  cached: boolean;
  expiresInSeconds: number | null;
}

export interface PlaylistSummary {
  id: string;
  ownerId: string;
  ownerUsername: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  isPublic: boolean;
  trackCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlaylistTrackItem {
  position: number;
  addedAt: string;
  track: Track;
}

export interface PlaylistDetail {
  id: string;
  ownerId: string;
  ownerUsername: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  isPublic: boolean;
  tracks: PlaylistTrackItem[];
  createdAt: string;
  updatedAt: string;
}

export interface CreatePlaylistRequest {
  name: string;
  description?: string;
  coverUrl?: string;
  isPublic?: boolean;
}

export interface UpdatePlaylistRequest {
  name?: string;
  description?: string;
  coverUrl?: string;
  isPublic?: boolean;
}

export interface LikeStatusResponse {
  trackId: string;
  liked: boolean;
}

export interface LikedTrackItem {
  likedAt: string;
  track: Track;
}

export interface RecordPlayRequest {
  trackId: string;
  listenedMs: number;
  completed: boolean;
  skipped: boolean;
}

export interface ListeningHistoryItem {
  id: string;
  playedAt: string;
  listenedMs: number;
  completed: boolean;
  skipped: boolean;
  track: Track;
}

export interface PageResponse<T> {
  items: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
}

export interface ApiErrorPayload {
  timestamp?: string;
  status: number;
  error?: string;
  message: string;
  path?: string;
  validationErrors?: Record<string, string>;
}
