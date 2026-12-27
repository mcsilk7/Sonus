from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass

from app.core.config import Settings, get_settings
from app.core.db import Database
from app.services.storage import StorageService

logger = logging.getLogger("sonus.ml.lru_cleaner")


@dataclass(slots=True)
class EvictionStats:
    initial_bytes: int
    remaining_bytes: int
    max_bytes: int
    evicted_count: int
    freed_bytes: int


class LRUCacheCleaner:
    """
    Enforces CACHE_MAX_SIZE_BYTES across cached remote tracks (YOUTUBE / SOUNDCLOUD)
    stored in Cloudflare R2 / MinIO by evicting least-recently-accessed tracks first.

    ARCHITECTURAL INVARIANT:
    Tracks with `source_provider = 'LOCAL'` are NEVER evicted (enforced both in SQL
    and in Python guard checks).
    """

    def __init__(
        self,
        settings: Settings,
        db: Database,
        storage: StorageService,
    ) -> None:
        self._settings = settings
        self._db = db
        self._storage = storage

    async def run_once(self) -> EvictionStats:
        max_bytes = max(0, int(self._settings.cache_max_size_bytes))
        initial_bytes = await self._db.get_cached_remote_total_bytes()
        current_bytes = initial_bytes
        evicted_count = 0
        freed_bytes = 0

        if current_bytes <= max_bytes:
            logger.debug(
                "LRU cache within limit: %d / %d bytes (%.1f%%)",
                current_bytes,
                max_bytes,
                (current_bytes / max_bytes * 100.0) if max_bytes > 0 else 0.0,
            )
            return EvictionStats(
                initial_bytes=initial_bytes,
                remaining_bytes=current_bytes,
                max_bytes=max_bytes,
                evicted_count=0,
                freed_bytes=0,
            )

        logger.info(
            "LRU cache exceeds limit (%d > %d bytes); evicting oldest non-LOCAL objects",
            current_bytes,
            max_bytes,
        )

        while current_bytes > max_bytes:
            candidates = await self._db.list_lru_eviction_candidates(limit=50)
            if not candidates:
                break

            progressed = False
            for track in candidates:
                if current_bytes <= max_bytes:
                    break

                # Defense-in-depth invariant: NEVER delete LOCAL tracks
                if track.source_provider.upper() == "LOCAL":
                    logger.error(
                        "Safety guard blocked eviction attempt for LOCAL track %s",
                        track.id,
                    )
                    continue

                if track.storage_key:
                    try:
                        await self._storage.delete_object(track.storage_key)
                    except Exception as exc:
                        logger.error(
                            "Failed to delete R2/MinIO object '%s' for track %s: %s",
                            track.storage_key,
                            track.id,
                            exc,
                        )
                        continue

                updated = await self._db.mark_track_evicted(track.id)
                if not updated:
                    continue

                size_bytes = max(0, int(track.file_size_bytes or 0))
                current_bytes = max(0, current_bytes - size_bytes)
                freed_bytes += size_bytes
                evicted_count += 1
                progressed = True

                logger.info(
                    "LRU evicted track %s (%s:%s, %d bytes, key=%s)",
                    track.id,
                    track.source_provider,
                    track.external_id,
                    size_bytes,
                    track.storage_key,
                )

            if not progressed:
                logger.warning("LRU cleaner made no progress in current batch; stopping cycle")
                break

        logger.info(
            "LRU eviction finished: evicted=%d freed=%d bytes remaining=%d / %d bytes",
            evicted_count,
            freed_bytes,
            current_bytes,
            max_bytes,
        )
        return EvictionStats(
            initial_bytes=initial_bytes,
            remaining_bytes=current_bytes,
            max_bytes=max_bytes,
            evicted_count=evicted_count,
            freed_bytes=freed_bytes,
        )


async def _run_cli() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )
    settings = get_settings()
    db = Database(settings.database_url)
    storage = StorageService(settings)
    await db.open()
    try:
        cleaner = LRUCacheCleaner(settings=settings, db=db, storage=storage)
        stats = await cleaner.run_once()
        logger.info(
            "One-shot LRU cleanup complete: evicted=%d freed=%d bytes remaining=%d/%d bytes",
            stats.evicted_count,
            stats.freed_bytes,
            stats.remaining_bytes,
            stats.max_bytes,
        )
    finally:
        await db.close()


if __name__ == "__main__":
    asyncio.run(_run_cli())
