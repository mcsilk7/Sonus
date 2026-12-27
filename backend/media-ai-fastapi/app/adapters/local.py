from __future__ import annotations

from app.adapters.base import MediaProviderAdapter
from app.core.db import Database
from app.models.schemas import ResolvedStreamInfo, SearchTrackResult, SourceProvider


class LocalAdapter(MediaProviderAdapter):
    def __init__(self, db: Database) -> None:
        self._db = db

    @property
    def provider(self) -> SourceProvider:
        return SourceProvider.LOCAL

    async def search(self, query: str, limit: int) -> list[SearchTrackResult]:
        rows = await self._db.search_local_tracks(query, limit)
        return [
            SearchTrackResult(
                trackId=row.id,
                sourceProvider=SourceProvider.LOCAL,
                externalId=row.external_id,
                title=row.title,
                artist=row.artist,
                album=row.album,
                durationMs=row.duration_ms,
                coverUrl=row.cover_url,
                sourceUrl=row.source_url,
            )
            for row in rows
        ]

    async def resolve_stream(
        self, external_id: str, source_url: str | None = None
    ) -> ResolvedStreamInfo:
        raise NotImplementedError("LOCAL tracks are served directly via R2/S3 presigned URLs")
