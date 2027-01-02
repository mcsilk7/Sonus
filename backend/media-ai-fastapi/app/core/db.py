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


@dataclass(slots=True)
class UserInteractionRecord:
    track_id: UUID
    audio_embedding_text: str
    kind: str  # "LIKE" | "PLAY"
    completed: bool
    skipped: bool


@dataclass(slots=True)
class RecentTrackInteraction:
    user_id: UUID
    kind: str  # "LIKE" | "PLAY"
    completed: bool
    skipped: bool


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

    async def find_tracks_for_import_matching(
        self,
        title_tokens: list[str],
        artist_tokens: list[str],
        raw_title: str,
        limit: int = 25,
    ) -> list[TrackRecord]:
        """
        Priority 1 lookup for playlist import across all providers (LOCAL, YOUTUBE, SOUNDCLOUD).
        Fetches a compact candidate set from PostgreSQL for Python-side normalized scoring.
        """
        conditions: list[str] = []
        params: list[Any] = []

        cleaned_title = raw_title.strip()
        if cleaned_title:
            conditions.append("LOWER(title) = LOWER(%s)")
            params.append(cleaned_title)

        significant_title_tokens = [t for t in title_tokens if len(t) >= 3][:3]
        if significant_title_tokens:
            token_clauses = " AND ".join(["title ILIKE %s" for _ in significant_title_tokens])
            conditions.append(f"({token_clauses})")
            params.extend([f"%{tok}%" for tok in significant_title_tokens])
        elif title_tokens:
            conditions.append("title ILIKE %s")
            params.append(f"%{title_tokens[0]}%")

        if not conditions:
            return []

        where_title = " OR ".join(conditions)
        artist_clause = ""
        significant_artist = next((t for t in artist_tokens if len(t) >= 3), None)
        if significant_artist:
            artist_clause = "OR (artist ILIKE %s AND title ILIKE %s)"
            title_hint = significant_title_tokens[0] if significant_title_tokens else cleaned_title[:32]
            params.extend([f"%{significant_artist}%", f"%{title_hint}%"])

        sql = f"""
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
            WHERE ({where_title}) {artist_clause}
            ORDER BY
                CASE WHEN LOWER(title) = LOWER(%s) THEN 0 ELSE 1 END,
                CASE source_provider
                    WHEN 'LOCAL' THEN 0
                    WHEN 'YOUTUBE' THEN 1
                    ELSE 2
                END,
                created_at DESC
            LIMIT %s
        """
        params.extend([cleaned_title, limit])

        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, tuple(params))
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
                last_accessed_at = NOW(),
                updated_at = NOW()
            WHERE id = %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (storage_key, mime_type, file_size_bytes, track_id))
            await conn.commit()

    async def touch_track_accessed(self, track_id: UUID) -> None:
        sql = """
            UPDATE tracks
            SET last_accessed_at = NOW()
            WHERE id = %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (track_id,))
            await conn.commit()

    # -------------------------------------------------------------------------
    # ML & Embedding Persistence (pgvector - exclusively managed by FastAPI)
    # -------------------------------------------------------------------------

    async def get_track_embedding_text(self, track_id: UUID) -> str | None:
        sql = """
            SELECT audio_embedding::text AS embedding_text
            FROM tracks
            WHERE id = %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (track_id,))
                row = await cur.fetchone()
                if row is None:
                    return None
                return row["embedding_text"]

    async def save_track_audio_features(
        self,
        track_id: UUID,
        embedding_literal: str,
        bpm: float,
        energy: float,
    ) -> None:
        sql = """
            UPDATE tracks
            SET audio_embedding = %s::vector(512),
                bpm = %s,
                energy = %s,
                updated_at = NOW()
            WHERE id = %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (embedding_literal, bpm, energy, track_id))
            await conn.commit()

    async def get_user_taste(self, user_id: UUID) -> tuple[str | None, float] | None:
        sql = """
            SELECT
                taste_embedding::text AS embedding_text,
                COALESCE(taste_weight_sum, 0.0) AS taste_weight_sum
            FROM users
            WHERE id = %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (user_id,))
                row = await cur.fetchone()
                if row is None:
                    return None
                return row["embedding_text"], float(row["taste_weight_sum"])

    async def save_user_taste(
        self,
        user_id: UUID,
        embedding_literal: str | None,
        taste_weight_sum: float,
    ) -> None:
        sql = """
            UPDATE users
            SET taste_embedding = %s::vector(512),
                taste_weight_sum = %s,
                updated_at = NOW()
            WHERE id = %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (embedding_literal, taste_weight_sum, user_id))
            await conn.commit()

    async def list_tracks_for_backfill(
        self,
        provider_filter: str | None = None,
        limit: int | None = None,
        force: bool = False,
    ) -> list[TrackRecord]:
        conditions = [
            "storage_key IS NOT NULL",
            "(source_provider = 'LOCAL' OR is_cached = TRUE)",
        ]
        params: list[Any] = []

        if not force:
            conditions.append("audio_embedding IS NULL")

        if provider_filter and provider_filter.upper() != "ALL":
            conditions.append("source_provider = %s")
            params.append(provider_filter.upper())

        where_clause = " AND ".join(conditions)
        limit_clause = ""
        if limit is not None and limit > 0:
            limit_clause = "LIMIT %s"
            params.append(limit)

        sql = f"""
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
            WHERE {where_clause}
            ORDER BY created_at ASC
            {limit_clause}
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, tuple(params))
                rows = await cur.fetchall()
                return [self._map_track(row) for row in rows]

    async def list_users_for_taste_backfill(self, user_id: UUID | None = None) -> list[UUID]:
        if user_id is not None:
            sql = "SELECT id FROM users WHERE id = %s"
            params: tuple[Any, ...] = (user_id,)
        else:
            sql = """
                SELECT DISTINCT u.id
                FROM users u
                WHERE EXISTS (SELECT 1 FROM liked_tracks lt WHERE lt.user_id = u.id)
                   OR EXISTS (SELECT 1 FROM listening_history lh WHERE lh.user_id = u.id)
            """
            params = ()

        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, params)
                rows = await cur.fetchall()
                return [row["id"] for row in rows]

    async def get_user_interactions_with_embeddings(
        self, user_id: UUID
    ) -> list[UserInteractionRecord]:
        sql = """
            SELECT
                ev.track_id,
                t.audio_embedding::text AS embedding_text,
                ev.kind,
                ev.completed,
                ev.skipped,
                ev.event_ts
            FROM (
                SELECT
                    track_id,
                    'LIKE'::text AS kind,
                    FALSE AS completed,
                    FALSE AS skipped,
                    liked_at AS event_ts
                FROM liked_tracks
                WHERE user_id = %s

                UNION ALL

                SELECT
                    track_id,
                    'PLAY'::text AS kind,
                    completed,
                    skipped,
                    played_at AS event_ts
                FROM listening_history
                WHERE user_id = %s
            ) ev
            JOIN tracks t ON t.id = ev.track_id
            WHERE t.audio_embedding IS NOT NULL
            ORDER BY ev.event_ts ASC
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (user_id, user_id))
                rows = await cur.fetchall()
                return [
                    UserInteractionRecord(
                        track_id=row["track_id"],
                        audio_embedding_text=row["embedding_text"],
                        kind=row["kind"],
                        completed=bool(row["completed"]),
                        skipped=bool(row["skipped"]),
                    )
                    for row in rows
                ]

    async def get_recent_track_interactions(
        self, track_id: UUID, within_minutes: int = 10
    ) -> list[RecentTrackInteraction]:
        sql = """
            SELECT user_id, kind, completed, skipped
            FROM (
                SELECT
                    user_id,
                    'LIKE'::text AS kind,
                    FALSE AS completed,
                    FALSE AS skipped,
                    liked_at AS event_ts
                FROM liked_tracks
                WHERE track_id = %s
                  AND liked_at >= NOW() - (%s * INTERVAL '1 minute')

                UNION ALL

                SELECT
                    user_id,
                    'PLAY'::text AS kind,
                    completed,
                    skipped,
                    played_at AS event_ts
                FROM listening_history
                WHERE track_id = %s
                  AND played_at >= NOW() - (%s * INTERVAL '1 minute')
            ) recent
            ORDER BY event_ts ASC
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (track_id, within_minutes, track_id, within_minutes))
                rows = await cur.fetchall()
                return [
                    RecentTrackInteraction(
                        user_id=row["user_id"],
                        kind=row["kind"],
                        completed=bool(row["completed"]),
                        skipped=bool(row["skipped"]),
                    )
                    for row in rows
                ]

    # -------------------------------------------------------------------------
    # Recommendations (pgvector similarity, 48h history, likes, cold start)
    # -------------------------------------------------------------------------

    async def get_recent_played_track_ids(
        self, user_id: UUID, hours: int = 48
    ) -> set[UUID]:
        sql = """
            SELECT DISTINCT track_id
            FROM listening_history
            WHERE user_id = %s
              AND played_at >= NOW() - (%s * INTERVAL '1 hour')
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (user_id, hours))
                rows = await cur.fetchall()
                return {row["track_id"] for row in rows}

    async def find_similar_tracks_by_vector(
        self,
        embedding_literal: str,
        limit: int,
        exclude_ids: list[UUID] | None = None,
    ) -> list[tuple[TrackRecord, float]]:
        exclude = list(exclude_ids) if exclude_ids else []
        if exclude:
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
                    is_cached,
                    GREATEST(0.0, 1.0 - (audio_embedding <=> %s::vector(512))) AS similarity
                FROM tracks
                WHERE audio_embedding IS NOT NULL
                  AND NOT (id = ANY(%s))
                ORDER BY audio_embedding <=> %s::vector(512) ASC
                LIMIT %s
            """
            params: tuple[Any, ...] = (embedding_literal, exclude, embedding_literal, limit)
        else:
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
                    is_cached,
                    GREATEST(0.0, 1.0 - (audio_embedding <=> %s::vector(512))) AS similarity
                FROM tracks
                WHERE audio_embedding IS NOT NULL
                ORDER BY audio_embedding <=> %s::vector(512) ASC
                LIMIT %s
            """
            params = (embedding_literal, embedding_literal, limit)

        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, params)
                rows = await cur.fetchall()
                return [(self._map_track(row), float(row["similarity"])) for row in rows]

    async def get_recent_liked_tracks(
        self, user_id: UUID, limit: int = 5
    ) -> list[TrackRecord]:
        sql = """
            SELECT
                t.id,
                t.source_provider,
                t.external_id,
                t.title,
                t.artist,
                t.album,
                t.duration_ms,
                t.cover_url,
                t.source_url,
                t.storage_key,
                t.mime_type,
                t.file_size_bytes,
                t.is_cached
            FROM liked_tracks lt
            JOIN tracks t ON t.id = lt.track_id
            WHERE lt.user_id = %s
            ORDER BY lt.liked_at DESC
            LIMIT %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (user_id, limit))
                rows = await cur.fetchall()
                return [self._map_track(row) for row in rows]

    async def get_forgotten_liked_tracks(
        self,
        user_id: UUID,
        not_played_days: int = 14,
        limit: int = 15,
    ) -> list[TrackRecord]:
        sql = """
            WITH last_plays AS (
                SELECT track_id, MAX(played_at) AS last_played_at
                FROM listening_history
                WHERE user_id = %s
                GROUP BY track_id
            )
            SELECT
                t.id,
                t.source_provider,
                t.external_id,
                t.title,
                t.artist,
                t.album,
                t.duration_ms,
                t.cover_url,
                t.source_url,
                t.storage_key,
                t.mime_type,
                t.file_size_bytes,
                t.is_cached
            FROM liked_tracks lt
            JOIN tracks t ON t.id = lt.track_id
            LEFT JOIN last_plays lp ON lp.track_id = lt.track_id
            WHERE lt.user_id = %s
              AND (
                  lp.last_played_at IS NULL
                  OR lp.last_played_at < NOW() - (%s * INTERVAL '1 day')
              )
            ORDER BY lp.last_played_at ASC NULLS FIRST, lt.liked_at ASC
            LIMIT %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (user_id, user_id, not_played_days, limit))
                rows = await cur.fetchall()
                if not rows and not_played_days > 2:
                    await cur.execute(sql, (user_id, user_id, 2, limit))
                    rows = await cur.fetchall()
                return [self._map_track(row) for row in rows]

    async def get_cold_start_popular_tracks(
        self,
        limit: int = 30,
        exclude_ids: list[UUID] | None = None,
    ) -> list[TrackRecord]:
        exclude = list(exclude_ids) if exclude_ids else []
        where_exclude = "WHERE NOT (t.id = ANY(%s))" if exclude else ""
        sql = f"""
            WITH play_stats AS (
                SELECT
                    track_id,
                    SUM(CASE WHEN completed THEN 2 WHEN skipped THEN 0 ELSE 1 END) AS play_score
                FROM listening_history
                GROUP BY track_id
            ),
            like_stats AS (
                SELECT track_id, COUNT(*) * 3 AS like_score
                FROM liked_tracks
                GROUP BY track_id
            )
            SELECT
                t.id,
                t.source_provider,
                t.external_id,
                t.title,
                t.artist,
                t.album,
                t.duration_ms,
                t.cover_url,
                t.source_url,
                t.storage_key,
                t.mime_type,
                t.file_size_bytes,
                t.is_cached
            FROM tracks t
            LEFT JOIN play_stats ps ON ps.track_id = t.id
            LEFT JOIN like_stats ls ON ls.track_id = t.id
            {where_exclude}
            ORDER BY (COALESCE(ps.play_score, 0) + COALESCE(ls.like_score, 0) + random() * 3.0) DESC,
                     t.created_at DESC
            LIMIT %s
        """
        params: tuple[Any, ...] = (exclude, limit) if exclude else (limit,)
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, params)
                rows = await cur.fetchall()
                return [self._map_track(row) for row in rows]

    async def get_tracks_by_ids(self, track_ids: list[UUID]) -> list[TrackRecord]:
        if not track_ids:
            return []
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
            WHERE id = ANY(%s)
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (list(track_ids),))
                rows = await cur.fetchall()
                by_id = {row["id"]: self._map_track(row) for row in rows}
                return [by_id[tid] for tid in track_ids if tid in by_id]

    async def get_track_embeddings_by_ids(
        self, track_ids: list[UUID]
    ) -> list[tuple[UUID, str]]:
        if not track_ids:
            return []
        sql = """
            SELECT id, audio_embedding::text AS embedding_text
            FROM tracks
            WHERE id = ANY(%s)
              AND audio_embedding IS NOT NULL
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (list(track_ids),))
                rows = await cur.fetchall()
                by_id = {row["id"]: row["embedding_text"] for row in rows}
                return [(tid, by_id[tid]) for tid in track_ids if tid in by_id]

    async def upsert_discovered_track(
        self,
        source_provider: str,
        external_id: str,
        title: str,
        artist: str,
        album: str | None,
        duration_ms: int,
        cover_url: str | None,
        source_url: str | None,
    ) -> TrackRecord:
        sql = """
            INSERT INTO tracks (
                source_provider,
                external_id,
                title,
                artist,
                album,
                duration_ms,
                cover_url,
                source_url
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (source_provider, external_id) DO UPDATE
            SET
                title = COALESCE(NULLIF(EXCLUDED.title, ''), tracks.title),
                artist = COALESCE(NULLIF(EXCLUDED.artist, ''), tracks.artist),
                album = COALESCE(EXCLUDED.album, tracks.album),
                duration_ms = CASE
                    WHEN tracks.duration_ms = 0 AND EXCLUDED.duration_ms > 0 THEN EXCLUDED.duration_ms
                    ELSE tracks.duration_ms
                END,
                cover_url = COALESCE(EXCLUDED.cover_url, tracks.cover_url),
                source_url = COALESCE(EXCLUDED.source_url, tracks.source_url),
                updated_at = NOW()
            RETURNING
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
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    sql,
                    (
                        source_provider,
                        external_id,
                        title,
                        artist,
                        album,
                        max(0, duration_ms),
                        cover_url,
                        source_url,
                    ),
                )
                row = await cur.fetchone()
            await conn.commit()
            assert row is not None
            return self._map_track(row)

    # -------------------------------------------------------------------------
    # LRU Cache Cleaner (NEVER touches source_provider = 'LOCAL')
    # -------------------------------------------------------------------------

    async def get_cached_remote_total_bytes(self) -> int:
        sql = """
            SELECT COALESCE(SUM(COALESCE(file_size_bytes, 0)), 0) AS total_bytes
            FROM tracks
            WHERE is_cached = TRUE
              AND source_provider <> 'LOCAL'
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql)
                row = await cur.fetchone()
                return int(row["total_bytes"]) if row else 0

    async def list_lru_eviction_candidates(self, limit: int = 50) -> list[TrackRecord]:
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
            WHERE is_cached = TRUE
              AND source_provider <> 'LOCAL'
            ORDER BY last_accessed_at ASC NULLS FIRST, updated_at ASC
            LIMIT %s
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (limit,))
                rows = await cur.fetchall()
                return [self._map_track(row) for row in rows]

    async def list_cached_tracks_by_provider(
        self,
        provider: str | None = "SOUNDCLOUD",
        limit: int | None = None,
    ) -> list[TrackRecord]:
        """
        Lists cached remote tracks (NEVER returns `LOCAL` tracks) for cache inspection / cleanup.
        """
        conditions = [
            "is_cached = TRUE",
            "source_provider <> 'LOCAL'",
        ]
        params: list[Any] = []
        if provider and provider.strip().upper() != "ALL":
            conditions.append("source_provider = %s")
            params.append(provider.strip().upper())

        where_clause = " AND ".join(conditions)
        limit_clause = ""
        if limit is not None and limit > 0:
            limit_clause = "LIMIT %s"
            params.append(limit)

        sql = f"""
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
            WHERE {where_clause}
            ORDER BY updated_at DESC
            {limit_clause}
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, tuple(params))
                rows = await cur.fetchall()
                return [self._map_track(row) for row in rows]

    async def mark_track_evicted(self, track_id: UUID) -> bool:
        sql = """
            UPDATE tracks
            SET is_cached = FALSE,
                storage_key = NULL,
                file_size_bytes = NULL,
                mime_type = NULL,
                updated_at = NOW()
            WHERE id = %s
              AND source_provider <> 'LOCAL'
        """
        async with self._pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(sql, (track_id,))
                updated = cur.rowcount > 0
            await conn.commit()
            return updated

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
