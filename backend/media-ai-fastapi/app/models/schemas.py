from __future__ import annotations

from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel, Field


class SourceProvider(StrEnum):
    YOUTUBE = "YOUTUBE"
    SOUNDCLOUD = "SOUNDCLOUD"
    LOCAL = "LOCAL"


class RecommendationReason(StrEnum):
    VECTOR_SIMILARITY = "VECTOR_SIMILARITY"
    YTMUSIC_DISCOVERY = "YTMUSIC_DISCOVERY"
    FORGOTTEN_FAVORITE = "FORGOTTEN_FAVORITE"
    COLD_START_POPULAR = "COLD_START_POPULAR"
    COLD_START_DISCOVERY = "COLD_START_DISCOVERY"
    SESSION_AUTOPLAY = "SESSION_AUTOPLAY"
    FALLBACK_CATALOG = "FALLBACK_CATALOG"


class SearchTrackResult(BaseModel):
    trackId: UUID | None = None
    sourceProvider: SourceProvider
    externalId: str
    title: str
    artist: str
    artistBrowseId: str | None = None
    album: str | None = None
    albumBrowseId: str | None = None
    durationMs: int = 0
    coverUrl: str | None = None
    sourceUrl: str | None = None


class SearchResponse(BaseModel):
    query: str
    results: list[SearchTrackResult] = Field(default_factory=list)
    providerErrors: dict[str, str] = Field(default_factory=dict)


class PresignResponse(BaseModel):
    trackId: UUID
    presignedUrl: str
    storageKey: str
    mimeType: str | None = None
    expiresInSeconds: int


class ResolvedStreamInfo(BaseModel):
    streamUrl: str
    mimeType: str
    extension: str
    contentLength: int | None = None
    httpHeaders: dict[str, str] = Field(default_factory=dict)
    protocol: str | None = None
    isHls: bool = False


class CacheTriggerResponse(BaseModel):
    trackId: UUID
    status: str


class RecommendedTrackDto(BaseModel):
    trackId: UUID
    sourceProvider: SourceProvider
    externalId: str
    title: str
    artist: str
    album: str | None = None
    durationMs: int = 0
    coverUrl: str | None = None
    sourceUrl: str | None = None
    cached: bool = False
    score: float = 0.0
    reason: RecommendationReason


class HomeRecommendationsResponse(BaseModel):
    userId: UUID
    coldStart: bool
    items: list[RecommendedTrackDto] = Field(default_factory=list)


class AutoplayRequest(BaseModel):
    trackIds: list[UUID] = Field(..., min_length=1, max_length=3)
    excludeTrackIds: list[UUID] = Field(default_factory=list, max_length=200)
    userId: UUID | None = None
    limit: int = Field(default=10, ge=1, le=30)


class AutoplayRecommendationsResponse(BaseModel):
    seedTrackIds: list[UUID]
    items: list[RecommendedTrackDto] = Field(default_factory=list)


# -----------------------------------------------------------------------------
# Rich Metadata & Explore (v1.4)
# -----------------------------------------------------------------------------


class SyncedLyricLine(BaseModel):
    startTimeMs: int
    endTimeMs: int | None = None
    text: str


class LyricsResponse(BaseModel):
    externalId: str
    found: bool
    hasTimestamps: bool = False
    plainLyrics: str | None = None
    syncedLyrics: list[SyncedLyricLine] = Field(default_factory=list)
    source: str | None = None


class SearchSuggestionsResponse(BaseModel):
    query: str
    suggestions: list[str] = Field(default_factory=list)


class ArtistAlbumSummary(BaseModel):
    browseId: str
    title: str
    year: str | None = None
    thumbnailUrl: str | None = None
    type: str = "ALBUM"


class RelatedArtistSummary(BaseModel):
    browseId: str
    name: str
    subscribers: str | None = None
    thumbnailUrl: str | None = None


class ArtistDetailResponse(BaseModel):
    browseId: str
    name: str
    description: str | None = None
    subscribers: str | None = None
    bannerUrl: str | None = None
    thumbnailUrl: str | None = None
    topTracks: list[SearchTrackResult] = Field(default_factory=list)
    topSongs: list[SearchTrackResult] = Field(default_factory=list)
    albums: list[ArtistAlbumSummary] = Field(default_factory=list)
    singles: list[ArtistAlbumSummary] = Field(default_factory=list)
    relatedArtists: list[RelatedArtistSummary] = Field(default_factory=list)


class AlbumDetailResponse(BaseModel):
    browseId: str
    title: str
    artist: str
    artistBrowseId: str | None = None
    year: str | None = None
    description: str | None = None
    trackCount: int = 0
    duration: str | None = None
    coverUrl: str | None = None
    tracks: list[SearchTrackResult] = Field(default_factory=list)


class ChartTrackItem(SearchTrackResult):
    rank: str | None = None
    trend: str | None = None


class ChartArtistSummary(BaseModel):
    browseId: str
    name: str
    subscribers: str | None = None
    rank: str | None = None
    trend: str | None = None
    thumbnailUrl: str | None = None


class ExploreChartsResponse(BaseModel):
    country: str
    songs: list[ChartTrackItem] = Field(default_factory=list)
    trending: list[ChartTrackItem] = Field(default_factory=list)
    artists: list[ChartArtistSummary] = Field(default_factory=list)


class MoodCategoryItem(BaseModel):
    title: str
    params: str


class MoodCategorySection(BaseModel):
    title: str
    items: list[MoodCategoryItem] = Field(default_factory=list)


class MoodCategoriesResponse(BaseModel):
    sections: list[MoodCategorySection] = Field(default_factory=list)


class MoodPlaylistSummary(BaseModel):
    playlistId: str
    title: str
    description: str | None = None
    author: str | None = None
    thumbnailUrl: str | None = None


class MoodPlaylistsResponse(BaseModel):
    params: str
    playlists: list[MoodPlaylistSummary] = Field(default_factory=list)


class ExplorePlaylistDetailResponse(BaseModel):
    playlistId: str
    title: str
    description: str | None = None
    author: str | None = None
    coverUrl: str | None = None
    trackCount: int = 0
    tracks: list[SearchTrackResult] = Field(default_factory=list)


class PopularPlaylistItem(BaseModel):
    playlistId: str
    title: str
    description: str | None = None
    author: str | None = None
    thumbnailUrl: str | None = None
    trackCount: int | None = None
    badge: str | None = None


class PopularPlaylistSection(BaseModel):
    id: str
    title: str
    subtitle: str | None = None
    playlists: list[PopularPlaylistItem] = Field(default_factory=list)


class PopularPlaylistsResponse(BaseModel):
    country: str
    sections: list[PopularPlaylistSection] = Field(default_factory=list)
