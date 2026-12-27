from __future__ import annotations

from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel, Field


class SourceProvider(StrEnum):
    YOUTUBE = "YOUTUBE"
    SOUNDCLOUD = "SOUNDCLOUD"
    LOCAL = "LOCAL"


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
