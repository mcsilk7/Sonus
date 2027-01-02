export type SourceProvider = 'YOUTUBE' | 'SOUNDCLOUD' | 'LOCAL';

export type PlaybackMode = 'PRESIGNED_URL' | 'PROXY_STREAM';

export type RepeatMode = 'OFF' | 'ALL' | 'ONE';

export type RecommendationReason =
  | 'VECTOR_SIMILARITY'
  | 'YTMUSIC_DISCOVERY'
  | 'FORGOTTEN_FAVORITE'
  | 'COLD_START_POPULAR'
  | 'COLD_START_DISCOVERY'
  | 'SESSION_AUTOPLAY'
  | 'FALLBACK_CATALOG';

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

export interface DeviceCodeResponse {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export interface DeviceApproveResponse {
  status: 'APPROVED';
  userCode: string;
  approvedAt: number;
}

export interface DeviceTokenPollResultExpired {
  status: 'expired';
  message: string;
}

// -----------------------------------------------------------------------------
// Playlist File Import & Export (v2.0 — Etap 23)
// -----------------------------------------------------------------------------

export type ImportJobStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export type UnmatchedReason = 'NOT_FOUND' | 'LOW_CONFIDENCE' | 'ERROR';

export interface UnmatchedTrack {
  index: number;
  title: string;
  artist: string;
  album: string | null;
  reason: UnmatchedReason;
}

export interface ImportStartResponse {
  jobId: string;
  totalTracks: number;
  status: ImportJobStatus;
  playlistName: string;
  targetPlaylistId: string | null;
}

export interface ImportJobResponse {
  jobId: string;
  status: ImportJobStatus;
  processedCount: number;
  totalCount: number;
  matchedCount: number;
  unmatchedCount: number;
  playlistId: string | null;
  playlistName: string;
  sourceFileName: string;
  includeSoundCloudFallback: boolean;
  unmatchedTracks: UnmatchedTrack[];
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReactNativeFileAsset {
  uri: string;
  name: string;
  type?: string;
}

export interface PlaylistImportRequestOptions {
  file: File | Blob | ReactNativeFileAsset;
  fileName?: string;
  playlistName?: string;
  targetPlaylistId?: string;
  includeSoundCloudFallback?: boolean;
}

export type PlaylistExportFormat = 'json' | 'm3u';

export interface ExportedPlaylistPayload {
  fileName: string;
  contentType: string;
  content: string;
}

export type DeviceTokenPollResult =
  | { status: 'approved'; auth: AuthResponse }
  | { status: 'pending'; interval: number; expiresIn: number }
  | { status: 'expired'; message: string };

export interface Track {
  id: string;
  sourceProvider: SourceProvider;
  externalId: string;
  title: string;
  artist: string;
  artistBrowseId?: string | null;
  album: string | null;
  albumBrowseId?: string | null;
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

export interface DownloadResponse {
  trackId: string;
  mode: PlaybackMode;
  downloadUrl: string;
  fileSizeBytes: number | null;
  mimeType: string | null;
  coverUrl: string | null;
  suggestedFileName: string;
  cached: boolean;
  expiresInSeconds: number | null;
}

export interface CastUrlResponse {
  trackId: string;
  castUrl: string;
  coverUrl: string | null;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number;
  mimeType: string;
  expiresInSeconds: number;
}

export interface OfflineHistoryEntry {
  trackId: string;
  listenedMs: number;
  completed: boolean;
  skipped: boolean;
  playedAt: string;
}

export interface SyncHistoryRequest {
  entries: OfflineHistoryEntry[];
}

export interface SyncHistoryResponse {
  syncedCount: number;
  skippedMissingTracks: number;
  items: ListeningHistoryItem[];
}

export interface PlaylistSummary {
  id: string;
  ownerId: string;
  ownerUsername: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  coverUrls?: string[];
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

export interface RecommendedTrackItem {
  track: Track;
  isLiked: boolean;
  score: number;
  reason: RecommendationReason | string;
}

export interface HomeRecommendationsResponse {
  coldStart: boolean;
  items: RecommendedTrackItem[];
}

export interface AutoplayRequest {
  trackIds: string[];
  excludeTrackIds?: string[];
  limit?: number;
}

export interface AutoplayRecommendationsResponse {
  seedTrackIds: string[];
  items: RecommendedTrackItem[];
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

// -----------------------------------------------------------------------------
// Rich Metadata & Explore (v1.4)
// -----------------------------------------------------------------------------

export interface SyncedLyricLine {
  startTimeMs: number;
  endTimeMs: number | null;
  text: string;
}

export interface LyricsResponse {
  trackId: string;
  externalId: string;
  found: boolean;
  hasTimestamps: boolean;
  plainLyrics: string | null;
  syncedLyrics: SyncedLyricLine[];
  source: string | null;
}

export interface SearchSuggestionsResponse {
  query: string;
  suggestions: string[];
}

export interface EnrichedTrackItem {
  track: Track;
  sonusId: string;
  isLiked: boolean;
  artistBrowseId: string | null;
  albumBrowseId: string | null;
  rank: string | null;
  trend: string | null;
}

export interface ArtistAlbumItem {
  browseId: string;
  title: string;
  year: string | null;
  thumbnailUrl: string | null;
  type: string;
}

export interface RelatedArtistItem {
  browseId: string;
  name: string;
  subscribers: string | null;
  thumbnailUrl: string | null;
}

export interface ArtistDetailResponse {
  browseId: string;
  name: string;
  description: string | null;
  subscribers: string | null;
  bannerUrl: string | null;
  thumbnailUrl: string | null;
  saved?: boolean;
  topTracks?: EnrichedTrackItem[];
  topSongs: EnrichedTrackItem[];
  albums: ArtistAlbumItem[];
  singles: ArtistAlbumItem[];
  relatedArtists: RelatedArtistItem[];
}

export interface SavedArtist {
  id: string;
  browseId: string;
  name: string;
  subscribers: string | null;
  thumbnailUrl: string | null;
  savedAt: string;
}

export interface AlbumDetailResponse {
  browseId: string;
  title: string;
  artist: string;
  artistBrowseId: string | null;
  year: string | null;
  description: string | null;
  trackCount: number;
  duration: string | null;
  coverUrl: string | null;
  saved?: boolean;
  tracks: EnrichedTrackItem[];
}

export interface SavedAlbum {
  id: string;
  browseId: string;
  title: string;
  artist: string;
  artistBrowseId: string | null;
  year: string | null;
  coverUrl: string | null;
  trackCount: number;
  savedAt: string;
}

export interface ChartArtistItem {
  browseId: string;
  name: string;
  subscribers: string | null;
  rank: string | null;
  trend: string | null;
  thumbnailUrl: string | null;
}

export interface ExploreChartsResponse {
  country: string;
  songs: EnrichedTrackItem[];
  trending: EnrichedTrackItem[];
  artists: ChartArtistItem[];
}

export interface MoodItem {
  title: string;
  params: string;
}

export interface MoodSection {
  title: string;
  items: MoodItem[];
}

export interface MoodCategoriesResponse {
  sections: MoodSection[];
}

export interface MoodPlaylistItem {
  playlistId: string;
  title: string;
  description: string | null;
  author: string | null;
  thumbnailUrl: string | null;
}

export interface MoodPlaylistsResponse {
  params: string;
  playlists: MoodPlaylistItem[];
}

export interface ExplorePlaylistDetailResponse {
  playlistId: string;
  title: string;
  description: string | null;
  author: string | null;
  coverUrl: string | null;
  trackCount?: number;
  tracks: EnrichedTrackItem[];
}

export interface PopularPlaylistItem {
  playlistId: string;
  title: string;
  description: string | null;
  author: string | null;
  thumbnailUrl: string | null;
  trackCount: number | null;
  badge: string | null;
}

export interface PopularPlaylistSection {
  id: string;
  title: string;
  subtitle: string | null;
  playlists: PopularPlaylistItem[];
}

export interface PopularPlaylistsResponse {
  country: string;
  sections: PopularPlaylistSection[];
}

export interface SaveExplorePlaylistRequest {
  name?: string;
  description?: string;
  isPublic?: boolean;
  limit?: number;
}
