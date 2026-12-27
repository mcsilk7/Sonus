from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from uuid import UUID

import httpx

from app.adapters.base import MediaProviderAdapter
from app.core.config import Settings
from app.core.db import Database, TrackRecord
from app.core.redis_client import RedisCache
from app.models.schemas import (
    PresignResponse,
    ResolvedStreamInfo,
    SearchResponse,
    SearchTrackResult,
    SourceProvider,
)
from app.services.storage import StorageService

logger = logging.getLogger(__name__)


class TrackNotFoundError(Exception):
    pass


class TrackNotCachedError(Exception):
    pass


class MediaResolutionError(Exception):
    pass


class MediaService:
    def __init__(
        self,
        settings: Settings,
        db: Database,
        redis_cache: RedisCache,
        storage: StorageService,
        adapters: dict[SourceProvider, MediaProviderAdapter],
        http_client: httpx.AsyncClient,
    ) -> None:
        self._settings = settings
        self._db = db
        self._redis = redis_cache
        self._storage = storage
        self._adapters = adapters
        self._http_client = http_client
        self._background_tasks: set[asyncio.Task[None]] = set()

    async def search(
        self,
        query: str,
        providers: list[SourceProvider],
        limit_per_provider: int,
    ) -> SearchResponse:
        unique_providers = list(dict.fromkeys(providers))

        async def run_provider(
            provider: SourceProvider,
        ) -> tuple[SourceProvider, list[SearchTrackResult] | None, str | None]:
            adapter = self._adapters.get(provider)
            if adapter is None:
                return provider, None, f"Unsupported provider: {provider}"
            try:
                items = await asyncio.wait_for(
                    adapter.search(query, limit_per_provider),
                    timeout=self._settings.search_provider_timeout_seconds,
                )
                return provider, items, None
            except asyncio.TimeoutError:
                logger.warning("Search timed out for provider %s (query='%s')", provider, query)
                return provider, None, "Provider search timed out"
            except Exception as exc:
                logger.warning("Search failed for provider %s (query='%s'): %s", provider, query, exc)
                return provider, None, str(exc)

        outcomes = await asyncio.gather(*(run_provider(p) for p in unique_providers))

        merged_results: list[SearchTrackResult] = []
        provider_errors: dict[str, str] = {}

        for provider, items, error in outcomes:
            if error is not None:
                provider_errors[provider.value] = error
            elif items:
                merged_results.extend(items)

        return SearchResponse(
            query=query,
            results=merged_results,
            providerErrors=provider_errors,
        )

    async def get_track(self, track_id: UUID) -> TrackRecord:
        track = await self._db.get_track_by_id(track_id)
        if track is None:
            raise TrackNotFoundError(f"Track not found: {track_id}")
        return track

    async def get_presigned_url(self, track_id: UUID) -> PresignResponse:
        track = await self.get_track(track_id)
        if not track.storage_key or (track.source_provider != SourceProvider.LOCAL and not track.is_cached):
            raise TrackNotCachedError(f"Track {track_id} is not cached in object storage")

        url, ttl = await self._storage.generate_presigned_url(track.storage_key)
        try:
            await self._db.touch_track_accessed(track.id)
        except Exception as exc:
            logger.debug("Failed to update last_accessed_at for track %s: %s", track.id, exc)
        return PresignResponse(
            trackId=track.id,
            presignedUrl=url,
            storageKey=track.storage_key,
            mimeType=track.mime_type,
            expiresInSeconds=ttl,
        )

    async def resolve_stream(
        self, track: TrackRecord, force_refresh: bool = False
    ) -> ResolvedStreamInfo:
        provider = SourceProvider(track.source_provider)
        if provider == SourceProvider.LOCAL:
            raise MediaResolutionError("LOCAL tracks must be streamed via presigned URL")

        if not force_refresh:
            cached_data = await self._redis.get_resolved_stream(track.id)
            if cached_data:
                return ResolvedStreamInfo.model_validate(cached_data)

        adapter = self._adapters.get(provider)
        if adapter is None:
            raise MediaResolutionError(f"No adapter configured for provider {provider}")

        try:
            resolved = await adapter.resolve_stream(track.external_id, track.source_url)
        except Exception as exc:
            logger.error(
                "Failed to resolve stream for track %s (%s:%s): %s",
                track.id,
                track.source_provider,
                track.external_id,
                exc,
            )
            raise MediaResolutionError(f"Failed to resolve audio stream: {exc}") from exc

        await self._redis.set_resolved_stream(
            track.id,
            resolved.model_dump(),
            self._settings.stream_url_cache_ttl_seconds,
        )
        return resolved

    def schedule_background_cache(
        self, track: TrackRecord, resolved: ResolvedStreamInfo
    ) -> bool:
        if track.is_cached or track.source_provider == SourceProvider.LOCAL:
            return False

        task = asyncio.create_task(
            self._cache_track_worker(track, resolved),
            name=f"cache-track-{track.id}",
        )
        self._background_tasks.add(task)
        task.add_done_callback(self._background_tasks.discard)
        return True

    async def shutdown(self) -> None:
        if not self._background_tasks:
            return
        logger.info("Waiting for %d background cache task(s) to cancel", len(self._background_tasks))
        for task in list(self._background_tasks):
            task.cancel()
        await asyncio.gather(*self._background_tasks, return_exceptions=True)

    async def _cache_track_worker(
        self, track: TrackRecord, resolved: ResolvedStreamInfo
    ) -> None:
        lock_acquired = await self._redis.acquire_cache_lock(
            track.id, self._settings.cache_lock_ttl_seconds
        )
        if not lock_acquired:
            logger.debug("Cache job already running for track %s", track.id)
            return

        ext = resolved.extension.lstrip(".") or "webm"
        temp_file = self._settings.cache_path / f"{track.id}.{ext}.part"
        storage_key = f"tracks/{track.id}.{ext}"

        try:
            latest = await self._db.get_track_by_id(track.id)
            if latest is None or latest.is_cached:
                return

            headers = dict(resolved.httpHeaders)
            total_bytes = await self._download_to_file(resolved.streamUrl, headers, temp_file)
            if total_bytes <= 0:
                logger.warning("Downloaded empty audio file for track %s; skipping R2 upload", track.id)
                return

            await self._storage.upload_file(temp_file, storage_key, resolved.mimeType)
            await self._db.mark_track_cached(
                track_id=track.id,
                storage_key=storage_key,
                mime_type=resolved.mimeType,
                file_size_bytes=total_bytes,
            )
            try:
                await self._redis.publish_event(
                    self._settings.redis_events_stream,
                    {
                        "eventType": "TRACK_CACHED",
                        "trackId": str(track.id),
                        "sourceProvider": str(track.source_provider),
                        "storageKey": storage_key,
                    },
                )
            except Exception as exc:
                logger.warning("Failed to publish TRACK_CACHED event for track %s: %s", track.id, exc)
            logger.info(
                "Cached track %s (%s:%s) to object storage key=%s (%d bytes)",
                track.id,
                track.source_provider,
                track.external_id,
                storage_key,
                total_bytes,
            )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.error("Background cache failed for track %s: %s", track.id, exc)
        finally:
            self._safe_unlink(temp_file)
            try:
                await self._redis.release_cache_lock(track.id)
            except Exception as exc:
                logger.warning("Failed to release cache lock for track %s: %s", track.id, exc)

    async def _download_to_file(
        self, url: str, headers: dict[str, str], destination: Path
    ) -> int:
        total = 0
        async with self._http_client.stream("GET", url, headers=headers) as response:
            response.raise_for_status()
            with destination.open("wb") as file_obj:
                async for chunk in response.aiter_bytes(chunk_size=65536):
                    file_obj.write(chunk)
                    total += len(chunk)
        return total

    @staticmethod
    def _safe_unlink(path: Path) -> None:
        try:
            if path.exists():
                path.unlink()
        except OSError:
            pass
