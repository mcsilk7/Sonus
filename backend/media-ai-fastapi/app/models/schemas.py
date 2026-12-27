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
    album: str | None = None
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
