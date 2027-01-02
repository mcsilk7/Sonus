import type { ConnectDevicesMessage, ConnectStateResponse } from '../connect/types';
import type {
  AlbumDetailResponse,
  ApiErrorPayload,
  ArtistDetailResponse,
  AuthResponse,
  AuthTokens,
  AutoplayRecommendationsResponse,
  AutoplayRequest,
  CastUrlResponse,
  CreatePlaylistRequest,
  DeviceApproveResponse,
  DeviceCodeResponse,
  DeviceTokenPollResult,
  DownloadResponse,
  ExploreChartsResponse,
  ExplorePlaylistDetailResponse,
  ExportedPlaylistPayload,
  HomeRecommendationsResponse,
  ImportJobResponse,
  ImportStartResponse,
  LikedTrackItem,
  LikeStatusResponse,
  ListeningHistoryItem,
  LoginRequest,
  LyricsResponse,
  MoodCategoriesResponse,
  MoodPlaylistsResponse,
  PageResponse,
  PlaybackResponse,
  PlaylistDetail,
  PlaylistExportFormat,
  PlaylistImportRequestOptions,
  PlaylistSummary,
  PopularPlaylistsResponse,
  RecordPlayRequest,
  RegisterRequest,
  SavedAlbum,
  SavedArtist,
  SaveExplorePlaylistRequest,
  SearchResponse,
  SearchSuggestionsResponse,
  SourceProvider,
  SyncHistoryRequest,
  SyncHistoryResponse,
  Track,
  UpdatePlaylistRequest,
  User,
} from '../types';

export interface TokenStorage {
  getTokens(): Promise<AuthTokens | null> | AuthTokens | null;
  setTokens(tokens: AuthTokens | null): Promise<void> | void;
}

export class MemoryTokenStorage implements TokenStorage {
  private tokens: AuthTokens | null = null;

  getTokens(): AuthTokens | null {
    return this.tokens;
  }

  setTokens(tokens: AuthTokens | null): void {
    this.tokens = tokens;
  }
}

export class SonusApiError extends Error {
  readonly status: number;
  readonly validationErrors?: Record<string, string>;

  constructor(status: number, message: string, validationErrors?: Record<string, string>) {
    super(message);
    this.name = 'SonusApiError';
    this.status = status;
    this.validationErrors = validationErrors;
  }
}

export interface SonusApiClientOptions {
  /** Base URL of Spring Boot API, e.g. "http://localhost:8080/api/v1" */
  baseUrl: string;
  storage?: TokenStorage;
  onSessionExpired?: () => void;
}

/**
 * Extracts and formats a 6-character TV pairing PIN (`XXX-XXX`) from raw input
 * (e.g. `k7m9p2`, `K7M 9P2`) or from a scanned QR URL / deep link
 * (e.g. `https://.../tv/activate?code=K7M-9P2` or `sonus://tv/activate?code=K7M-9P2`).
 */
export function extractDeviceUserCode(input: string): string {
  const trimmed = (input || '').trim();
  if (!trimmed) {
    return '';
  }

  let candidate = trimmed;
  const queryMatch = trimmed.match(/[?&]code=([A-Za-z0-9-]+)/i);
  if (queryMatch && queryMatch[1]) {
    candidate = queryMatch[1];
  }

  const alnum = candidate.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
  if (alnum.length > 3) {
    return `${alnum.slice(0, 3)}-${alnum.slice(3)}`;
  }
  return alnum;
}

/**
 * Typed HTTP client that communicates EXCLUSIVELY with the Spring Boot Core API.
 * Handles Bearer JWT injection and single-flight refresh token rotation on HTTP 401.
 */
export class SonusApiClient {
  private baseUrl: string;
  private originUrl: string;
  private readonly storage: TokenStorage;
  private readonly onSessionExpired?: () => void;
  private refreshPromise: Promise<
    { status: 'refreshed'; tokens: AuthTokens } | { status: 'unauthorized' } | { status: 'network_error' }
  > | null = null;

  constructor(options: SonusApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.originUrl = this.extractOrigin(this.baseUrl);
    this.storage = options.storage ?? new MemoryTokenStorage();
    this.onSessionExpired = options.onSessionExpired;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getOriginUrl(): string {
    return this.originUrl;
  }

  /**
   * Builds the WebSocket endpoint URL for Spring STOMP Sonus Connect (`/ws/connect`).
   */
  getConnectWebSocketUrl(): string {
    const wsOrigin = this.originUrl.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    return `${wsOrigin}/ws/connect`;
  }

  setBaseUrl(nextBaseUrl: string): void {
    const normalized = nextBaseUrl.trim().replace(/\/+$/, '');
    if (!normalized) {
      return;
    }
    this.baseUrl = normalized;
    this.originUrl = this.extractOrigin(normalized);
  }

  resolveAudioSourceUrl(playback: PlaybackResponse): string {
    if (playback.streamUrl.startsWith('http://') || playback.streamUrl.startsWith('https://')) {
      return playback.streamUrl;
    }
    const normalizedPath = playback.streamUrl.startsWith('/')
      ? playback.streamUrl
      : `/${playback.streamUrl}`;
    return `${this.originUrl}${normalizedPath}`;
  }

  resolveDownloadSourceUrl(download: DownloadResponse): string {
    if (
      download.downloadUrl.startsWith('http://') ||
      download.downloadUrl.startsWith('https://')
    ) {
      return download.downloadUrl;
    }
    const normalizedPath = download.downloadUrl.startsWith('/')
      ? download.downloadUrl
      : `/${download.downloadUrl}`;
    return `${this.originUrl}${normalizedPath}`;
  }

  async getStoredTokens(): Promise<AuthTokens | null> {
    return await this.storage.getTokens();
  }

  async clearTokens(): Promise<void> {
    await this.storage.setTokens(null);
  }

  // ---------------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------------

  async register(payload: RegisterRequest): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuth: true,
    });
    await this.storage.setTokens({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    });
    return data;
  }

  async login(payload: LoginRequest): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuth: true,
    });
    await this.storage.setTokens({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    });
    return data;
  }

  async me(): Promise<User> {
    return this.request<User>('/auth/me');
  }

  async logout(): Promise<void> {
    await this.storage.setTokens(null);
  }

  // ---------------------------------------------------------------------------
  // TV Device Code Flow (PIN + QR)
  // ---------------------------------------------------------------------------

  async requestDeviceCode(): Promise<DeviceCodeResponse> {
    return this.request<DeviceCodeResponse>('/auth/device/code', {
      method: 'POST',
      skipAuth: true,
    });
  }

  async approveDeviceCode(userCodeOrUrl: string): Promise<DeviceApproveResponse> {
    const normalized = extractDeviceUserCode(userCodeOrUrl);
    return this.request<DeviceApproveResponse>('/auth/device/approve', {
      method: 'POST',
      body: JSON.stringify({ userCode: normalized }),
    });
  }

  async pollDeviceToken(deviceCode: string): Promise<DeviceTokenPollResult> {
    const response = await fetch(`${this.baseUrl}/auth/device/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceCode: deviceCode.trim() }),
    });

    if (response.status === 200) {
      const auth = (await response.json()) as AuthResponse;
      await this.storage.setTokens({
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken,
      });
      return { status: 'approved', auth };
    }

    if (response.status === 202) {
      const body = (await response.json().catch(() => ({}))) as {
        interval?: number;
        expiresIn?: number;
      };
      return {
        status: 'pending',
        interval: typeof body.interval === 'number' && body.interval > 0 ? body.interval : 3,
        expiresIn: typeof body.expiresIn === 'number' ? body.expiresIn : 0,
      };
    }

    if (response.status === 410) {
      const body = (await response.json().catch(() => ({}))) as { message?: string };
      return {
        status: 'expired',
        message: body.message || 'Kod urządzenia wygasł. Wygeneruj nowy kod.',
      };
    }

    let message = `HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as ApiErrorPayload;
      if (errBody?.message) {
        message = errBody.message;
      }
    } catch {
      // Non-JSON error body
    }
    throw new SonusApiError(response.status, message);
  }

  // ---------------------------------------------------------------------------
  // Search & Tracks & Playback
  // ---------------------------------------------------------------------------

  async search(
    query: string,
    providers: SourceProvider[] = ['YOUTUBE', 'SOUNDCLOUD', 'LOCAL'],
    limit = 10
  ): Promise<SearchResponse> {
    const params = new URLSearchParams({
      q: query,
      limit: String(limit),
    });
    if (providers.length > 0) {
      params.set('providers', providers.join(','));
    }
    return this.request<SearchResponse>(`/search?${params.toString()}`);
  }

  async listTracks(query?: string, page = 0, size = 20): Promise<PageResponse<Track>> {
    const params = new URLSearchParams({
      page: String(page),
      size: String(size),
    });
    if (query && query.trim().length > 0) {
      params.set('q', query.trim());
    }
    return this.request<PageResponse<Track>>(`/tracks?${params.toString()}`);
  }

  async getTrack(trackId: string): Promise<Track> {
    return this.request<Track>(`/tracks/${trackId}`);
  }

  async resolvePlayback(trackId: string): Promise<PlaybackResponse> {
    return this.request<PlaybackResponse>(`/tracks/${trackId}/playback`);
  }

  async resolveDownload(trackId: string): Promise<DownloadResponse> {
    return this.request<DownloadResponse>(`/tracks/${trackId}/download`);
  }

  async createCastUrl(
    trackId: string,
    compat: 'mp3' | 'original' = 'mp3'
  ): Promise<CastUrlResponse> {
    const params = new URLSearchParams({ compat });
    return this.request<CastUrlResponse>(`/tracks/${trackId}/cast-url?${params.toString()}`, {
      method: 'POST',
    });
  }

  async getConnectState(): Promise<ConnectStateResponse> {
    return this.request<ConnectStateResponse>('/connect/state');
  }

  async getConnectDevices(): Promise<ConnectDevicesMessage> {
    return this.request<ConnectDevicesMessage>('/connect/devices');
  }

  // ---------------------------------------------------------------------------
  // Playlists
  // ---------------------------------------------------------------------------

  async listPlaylists(): Promise<PlaylistSummary[]> {
    return this.request<PlaylistSummary[]>('/playlists');
  }

  async createPlaylist(payload: CreatePlaylistRequest): Promise<PlaylistSummary> {
    return this.request<PlaylistSummary>('/playlists', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async getPlaylist(playlistId: string): Promise<PlaylistDetail> {
    return this.request<PlaylistDetail>(`/playlists/${playlistId}`);
  }

  async updatePlaylist(playlistId: string, payload: UpdatePlaylistRequest): Promise<PlaylistSummary> {
    return this.request<PlaylistSummary>(`/playlists/${playlistId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  async deletePlaylist(playlistId: string): Promise<void> {
    await this.request<void>(`/playlists/${playlistId}`, {
      method: 'DELETE',
    });
  }

  async addTrackToPlaylist(playlistId: string, trackId: string): Promise<PlaylistDetail> {
    return this.request<PlaylistDetail>(`/playlists/${playlistId}/tracks`, {
      method: 'POST',
      body: JSON.stringify({ trackId }),
    });
  }

  async removeTrackFromPlaylist(playlistId: string, trackId: string): Promise<PlaylistDetail> {
    return this.request<PlaylistDetail>(`/playlists/${playlistId}/tracks/${trackId}`, {
      method: 'DELETE',
    });
  }

  async reorderPlaylistTracks(playlistId: string, trackIds: string[]): Promise<PlaylistDetail> {
    return this.request<PlaylistDetail>(`/playlists/${playlistId}/tracks/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ trackIds }),
    });
  }

  // ---------------------------------------------------------------------------
  // Likes
  // ---------------------------------------------------------------------------

  async listLikes(page = 0, size = 50): Promise<PageResponse<LikedTrackItem>> {
    const params = new URLSearchParams({ page: String(page), size: String(size) });
    return this.request<PageResponse<LikedTrackItem>>(`/likes?${params.toString()}`);
  }

  async likeTrack(trackId: string): Promise<LikeStatusResponse> {
    return this.request<LikeStatusResponse>(`/likes/${trackId}`, {
      method: 'PUT',
    });
  }

  async unlikeTrack(trackId: string): Promise<void> {
    await this.request<void>(`/likes/${trackId}`, {
      method: 'DELETE',
    });
  }

  // ---------------------------------------------------------------------------
  // Listening History (triggers TRACK_PLAYED on Redis Streams)
  // ---------------------------------------------------------------------------

  async listHistory(page = 0, size = 30): Promise<PageResponse<ListeningHistoryItem>> {
    const params = new URLSearchParams({ page: String(page), size: String(size) });
    return this.request<PageResponse<ListeningHistoryItem>>(`/history?${params.toString()}`);
  }

  async recordPlay(payload: RecordPlayRequest): Promise<ListeningHistoryItem> {
    return this.request<ListeningHistoryItem>('/history', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async syncOfflineHistory(payload: SyncHistoryRequest): Promise<SyncHistoryResponse> {
    return this.request<SyncHistoryResponse>('/history/sync', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // ---------------------------------------------------------------------------
  // AI Recommendations & Session Autoplay (v1.1)
  // ---------------------------------------------------------------------------

  async getHomeRecommendations(limit = 30): Promise<HomeRecommendationsResponse> {
    const params = new URLSearchParams({ limit: String(limit) });
    return this.request<HomeRecommendationsResponse>(
      `/recommendations/home?${params.toString()}`
    );
  }

  async getAutoplayRecommendations(
    payload: AutoplayRequest
  ): Promise<AutoplayRecommendationsResponse> {
    return this.request<AutoplayRecommendationsResponse>('/recommendations/autoplay', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // ---------------------------------------------------------------------------
  // Rich Metadata & Explore (v1.4)
  // ---------------------------------------------------------------------------

  async getTrackLyrics(trackId: string): Promise<LyricsResponse> {
    return this.request<LyricsResponse>(`/tracks/${trackId}/lyrics`);
  }

  async getSearchSuggestions(query: string): Promise<SearchSuggestionsResponse> {
    const params = new URLSearchParams({ q: query });
    return this.request<SearchSuggestionsResponse>(`/search/suggestions?${params.toString()}`);
  }

  async getArtist(browseId: string): Promise<ArtistDetailResponse> {
    return this.request<ArtistDetailResponse>(`/artists/${encodeURIComponent(browseId)}`);
  }

  async listSavedArtists(): Promise<SavedArtist[]> {
    return this.request<SavedArtist[]>('/artists/saved');
  }

  async saveArtist(browseId: string): Promise<SavedArtist> {
    return this.request<SavedArtist>(`/artists/${encodeURIComponent(browseId)}/save`, {
      method: 'POST',
    });
  }

  async unsaveArtist(browseId: string): Promise<void> {
    await this.request<void>(`/artists/${encodeURIComponent(browseId)}/save`, {
      method: 'DELETE',
    });
  }

  async getAlbum(browseId: string): Promise<AlbumDetailResponse> {
    return this.request<AlbumDetailResponse>(`/albums/${encodeURIComponent(browseId)}`);
  }

  async listSavedAlbums(): Promise<SavedAlbum[]> {
    return this.request<SavedAlbum[]>('/albums/saved');
  }

  async saveAlbum(browseId: string): Promise<SavedAlbum> {
    return this.request<SavedAlbum>(`/albums/${encodeURIComponent(browseId)}/save`, {
      method: 'POST',
    });
  }

  async unsaveAlbum(browseId: string): Promise<void> {
    await this.request<void>(`/albums/${encodeURIComponent(browseId)}/save`, {
      method: 'DELETE',
    });
  }

  async getExploreCharts(country = 'PL'): Promise<ExploreChartsResponse> {
    const params = new URLSearchParams({ country });
    return this.request<ExploreChartsResponse>(`/explore/charts?${params.toString()}`);
  }

  async getExploreMoods(): Promise<MoodCategoriesResponse> {
    return this.request<MoodCategoriesResponse>('/explore/moods');
  }

  async getExploreMoodPlaylists(moodParams: string): Promise<MoodPlaylistsResponse> {
    return this.request<MoodPlaylistsResponse>(
      `/explore/moods/${encodeURIComponent(moodParams)}`
    );
  }

  async getPopularPlaylists(country = 'PL'): Promise<PopularPlaylistsResponse> {
    const params = new URLSearchParams({ country });
    return this.request<PopularPlaylistsResponse>(
      `/explore/popular-playlists?${params.toString()}`
    );
  }

  async getExplorePlaylist(
    playlistId: string,
    limit = 50
  ): Promise<ExplorePlaylistDetailResponse> {
    const params = new URLSearchParams({ limit: String(limit) });
    return this.request<ExplorePlaylistDetailResponse>(
      `/explore/playlists/${encodeURIComponent(playlistId)}?${params.toString()}`
    );
  }

  async saveExplorePlaylist(
    playlistId: string,
    payload: SaveExplorePlaylistRequest = {}
  ): Promise<PlaylistDetail> {
    return this.request<PlaylistDetail>(
      `/explore/playlists/${encodeURIComponent(playlistId)}/save`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  }

  // ---------------------------------------------------------------------------
  // Playlist File Import & Export (v2.0 — Etap 23)
  // ---------------------------------------------------------------------------

  async importPlaylistFromFile(
    options: PlaylistImportRequestOptions
  ): Promise<ImportStartResponse> {
    const formData = new FormData();
    const { file, fileName, playlistName, targetPlaylistId, includeSoundCloudFallback } = options;

    if (typeof Blob !== 'undefined' && file instanceof Blob) {
      const resolvedName =
        fileName ?? (typeof File !== 'undefined' && file instanceof File ? file.name : 'playlist.csv');
      (
        formData as unknown as { append(name: string, value: Blob, fileName?: string): void }
      ).append('file', file, resolvedName);
    } else {
      // React Native FormData accepts { uri, name, type }
      const rnFile = file as { uri: string; name: string; type?: string };
      formData.append(
        'file',
        {
          uri: rnFile.uri,
          name: fileName ?? rnFile.name,
          type: rnFile.type ?? 'application/octet-stream',
        } as unknown as Blob
      );
    }

    if (playlistName && playlistName.trim().length > 0) {
      formData.append('playlistName', playlistName.trim());
    }
    if (targetPlaylistId && targetPlaylistId.trim().length > 0) {
      formData.append('targetPlaylistId', targetPlaylistId.trim());
    }
    formData.append(
      'includeSoundCloudFallback',
      includeSoundCloudFallback ? 'true' : 'false'
    );

    return this.request<ImportStartResponse>('/playlists/import', {
      method: 'POST',
      body: formData,
    });
  }

  async getImportJob(jobId: string): Promise<ImportJobResponse> {
    return this.request<ImportJobResponse>(
      `/playlists/import/${encodeURIComponent(jobId)}`
    );
  }

  async getRecentImports(): Promise<ImportJobResponse[]> {
    return this.request<ImportJobResponse[]>('/playlists/import');
  }

  async exportPlaylist(
    playlistId: string,
    format: PlaylistExportFormat = 'json'
  ): Promise<ExportedPlaylistPayload> {
    const tokens = await this.storage.getTokens();
    const headers = new Headers();
    if (tokens?.accessToken) {
      headers.set('Authorization', `Bearer ${tokens.accessToken}`);
    }

    const url = `${this.baseUrl}/playlists/${encodeURIComponent(playlistId)}/export?format=${encodeURIComponent(format)}`;
    let response = await fetch(url, { method: 'GET', headers });

    if (response.status === 401) {
      const outcome = await this.refreshTokensSingleFlight();
      if (outcome.status === 'refreshed') {
        headers.set('Authorization', `Bearer ${outcome.tokens.accessToken}`);
        response = await fetch(url, { method: 'GET', headers });
      }
    }

    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const errBody = (await response.json()) as ApiErrorPayload;
        if (errBody?.message) {
          message = errBody.message;
        }
      } catch {
        // Ignore non-JSON error
      }
      throw new SonusApiError(response.status, message);
    }

    const content = await response.text();
    const contentType = response.headers.get('Content-Type') ?? 'application/octet-stream';
    const disposition = response.headers.get('Content-Disposition') ?? '';
    const match = disposition.match(/filename="?([^";]+)"?/i);
    const fileName = match?.[1] ?? `sonus-playlist.${format === 'm3u' ? 'm3u8' : 'json'}`;
    return { fileName, contentType, content };
  }

  // ---------------------------------------------------------------------------
  // Internal HTTP plumbing
  // ---------------------------------------------------------------------------

  private async request<T>(
    path: string,
    init: RequestInit & { skipAuth?: boolean; isRetry?: boolean } = {}
  ): Promise<T> {
    const { skipAuth = false, isRetry = false, headers: rawHeaders, ...rest } = init;
    const headers = new Headers(rawHeaders);

    const isFormData = typeof FormData !== 'undefined' && rest.body instanceof FormData;
    if (rest.body && !isFormData && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    if (!skipAuth) {
      const tokens = await this.storage.getTokens();
      if (tokens?.accessToken) {
        headers.set('Authorization', `Bearer ${tokens.accessToken}`);
      }
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      ...rest,
      headers,
    });

    if (response.status === 401 && !skipAuth && !isRetry) {
      const outcome = await this.refreshTokensSingleFlight();
      if (outcome.status === 'refreshed') {
        return this.request<T>(path, { ...init, isRetry: true });
      }
      if (outcome.status === 'unauthorized') {
        await this.storage.setTokens(null);
        this.onSessionExpired?.();
      }
    }

    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      let validationErrors: Record<string, string> | undefined;
      try {
        const errBody = (await response.json()) as ApiErrorPayload;
        if (errBody?.message) {
          message = errBody.message;
        }
        validationErrors = errBody?.validationErrors;
      } catch {
        // Non-JSON error body
      }
      throw new SonusApiError(response.status, message, validationErrors);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  private async refreshTokensSingleFlight(): Promise<
    { status: 'refreshed'; tokens: AuthTokens } | { status: 'unauthorized' } | { status: 'network_error' }
  > {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      const existing = await this.storage.getTokens();
      if (!existing?.refreshToken) {
        return { status: 'unauthorized' as const };
      }

      try {
        const response = await fetch(`${this.baseUrl}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: existing.refreshToken }),
        });

        if (!response.ok) {
          return { status: 'unauthorized' as const };
        }

        const data = (await response.json()) as AuthResponse;
        const freshTokens: AuthTokens = {
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
        };
        await this.storage.setTokens(freshTokens);
        return { status: 'refreshed' as const, tokens: freshTokens };
      } catch {
        // Network offline/unreachable — do NOT wipe tokens or force logout
        return { status: 'network_error' as const };
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  private extractOrigin(apiBaseUrl: string): string {
    const match = apiBaseUrl.match(/^(https?:\/\/[^/]+)/i);
    return match ? match[1] : apiBaseUrl;
  }
}
