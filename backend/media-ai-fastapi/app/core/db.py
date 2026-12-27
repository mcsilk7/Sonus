from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool


@dataclass(slots=True)
class TrackRecord:
    id: UUID
    source_provider: str
    external_id: str
    title: str
    artist: str
    album: str | None
    duration_ms: int
    cover_url: str | None
    source_url: str | None
    storage_key: str | None
    mime_type: str | None
    file_size_bytes: int | None
    is_cached: bool


class Database:
    def __init__(self, database_url: str) -> None:
        self._pool = AsyncConnectionPool(
            conninfo=database_url,
            min_size=2,
            max_size=10,
            open=False,
            kwargs={"row_factory": dict_row},
        )

    async def open(self) -> None:
        await self._pool.open(wait=True)

    async def close(self) -> None:
        await self._pool.close()

    async def ping(self) -> bool:
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute("SELECT 1")
                row = await cur.fetchone()
                return row is not None

    async def get_track_by_id(self, track_id: UUID) -> TrackRecord | None:
        query = """
            SELECT
                id,
                source_provider,
                external_id,
                title,
                artist,
                album,
                duration_ms,
                cover_url,
                source_url,
                storage_key,
                mime_type,
                file_size_bytes,
                is_cached
            FROM tracks
            WHERE id = %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(query, (track_id,))
                row = await cur.fetchone()
                if row is None:
                    return None
                return self._map_track(row)

    async def search_local_tracks(self, query_text: str, limit: int) -> list[TrackRecord]:
        sql = """
            SELECT
                id,
                source_provider,
                external_id,
                title,
                artist,
                album,
                duration_ms,
                cover_url,
                source_url,
                storage_key,
                mime_type,
                file_size_bytes,
                is_cached
            FROM tracks
            WHERE source_provider = 'LOCAL'
              AND (
                  title ILIKE %s
                  OR artist ILIKE %s
                  OR COALESCE(album, '') ILIKE %s
              )
            ORDER BY
                CASE WHEN LOWER(title) = LOWER(%s) THEN 0 ELSE 1 END,
                created_at DESC
            LIMIT %s
        """
        pattern = f"%{query_text}%"
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (pattern, pattern, pattern, query_text, limit))
                rows = await cur.fetchall()
                return [self._map_track(row) for row in rows]

    async def mark_track_cached(
        self,
        track_id: UUID,
        storage_key: str,
        mime_type: str,
        file_size_bytes: int,
    ) -> None:
        sql = """
            UPDATE tracks
            SET storage_key = %s,
                mime_type = %s,
                file_size_bytes = %s,
                is_cached = TRUE,
                updated_at = NOW()
            WHERE id = %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (storage_key, mime_type, file_size_bytes, track_id))
            await conn.commit()

    @staticmethod
    def _map_track(row: dict[str, Any]) -> TrackRecord:
        return TrackRecord(
            id=row["id"],
            source_provider=row["source_provider"],
            external_id=row["external_id"],
            title=row["title"],
            artist=row["artist"],
            album=row["album"],
            duration_ms=row["duration_ms"],
            cover_url=row["cover_url"],
            source_url=row["source_url"],
            storage_key=row["storage_key"],
            mime_type=row["mime_type"],
            file_size_bytes=row["file_size_bytes"],
            is_cached=bool(row["is_cached"]),
        )
