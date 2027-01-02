from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any

import httpx

from app.core.config import Settings
from app.core.redis_client import RedisCache
from app.services.playlist_import_matcher import PlaylistImportMatcher

logger = logging.getLogger("sonus.import.processor")


class PlaylistImportProcessor:
    """
    Processes queued playlist import jobs from Redis Stream `sonus:playlist-imports`:
    - Loads parsed tracks from Redis (`sonus:import:{jobId}:tracks`)
    - Matches each track via PlaylistImportMatcher (DB -> ytmusicapi -> optional SoundCloud)
    - Reports progress every N tracks (default 5) to Spring Boot (and falls back to Redis directly)
    - Submits final matched/unmatched results to Spring Boot internal completion endpoint
    """

    def __init__(
        self,
        settings: Settings,
        redis_cache: RedisCache,
        matcher: PlaylistImportMatcher,
        http_client: httpx.AsyncClient,
    ) -> None:
        self._settings = settings
        self._redis = redis_cache
        self._matcher = matcher
        self._http = http_client

    async def process_job(
        self,
        job_id: str,
        *,
        include_soundcloud_fallback: bool = False,
    ) -> None:
        tracks_key = f"sonus:import:{job_id}:tracks"
        raw_tracks = await self._redis.get_json(tracks_key)
        if not isinstance(raw_tracks, list):
            logger.warning(
                "No parsed tracks payload found at Redis key '%s' for jobId=%s (expired or already processed)",
                tracks_key,
                job_id,
            )
            return

        total = len(raw_tracks)
        logger.info(
            "Starting playlist import jobId=%s (tracks=%d, sc_fallback=%s)",
            job_id,
            total,
            include_soundcloud_fallback,
        )

        matched_payloads: list[dict[str, Any]] = []
        unmatched_payloads: list[dict[str, Any]] = []
        batch_size = max(1, int(self._settings.import_progress_batch_size))

        # Mark job PROCESSING immediately
        await self._report_progress(job_id, processed=0, matched=0, unmatched=0)

        try:
            for pos, entry in enumerate(raw_tracks, start=1):
                if not isinstance(entry, dict):
                    continue
                index = int(entry.get("index", pos - 1))
                title = str(entry.get("title") or "").strip()
                artist = str(entry.get("artist") or "").strip()
                album = entry.get("album")

                try:
                    outcome = await self._matcher.match_track(
                        entry,
                        include_soundcloud_fallback=include_soundcloud_fallback,
                    )
                    if outcome.matched is not None:
                        matched_payloads.append(outcome.matched.to_callback_dict())
                    else:
                        unmatched_payloads.append(
                            {
                                "index": index,
                                "title": title,
                                "artist": artist,
                                "album": album,
                                "reason": outcome.unmatched_reason or "NOT_FOUND",
                            }
                        )
                except Exception as exc:
                    logger.warning(
                        "Per-track import match error in jobId=%s index=%d ('%s - %s'): %s",
                        job_id,
                        index,
                        artist,
                        title,
                        exc,
                    )
                    unmatched_payloads.append(
                        {
                            "index": index,
                            "title": title,
                            "artist": artist,
                            "album": album,
                            "reason": "ERROR",
                        }
                    )

                if pos % batch_size == 0 or pos == total:
                    await self._report_progress(
                        job_id,
                        processed=pos,
                        matched=len(matched_payloads),
                        unmatched=len(unmatched_payloads),
                    )

            await self._report_complete(
                job_id,
                status="COMPLETED",
                matched_tracks=matched_payloads,
                unmatched_tracks=unmatched_payloads,
                error_message=None,
            )
            logger.info(
                "Finished playlist import jobId=%s (matched=%d, unmatched=%d)",
                job_id,
                len(matched_payloads),
                len(unmatched_payloads),
            )
        except Exception as exc:
            logger.exception("Fatal error while processing playlist import jobId=%s: %s", job_id, exc)
            try:
                await self._report_complete(
                    job_id,
                    status="FAILED",
                    matched_tracks=[],
                    unmatched_tracks=unmatched_payloads,
                    error_message=f"Worker error: {exc}",
                )
            except Exception as report_exc:
                logger.error("Failed to report FAILED state for jobId=%s: %s", job_id, report_exc)
                await self._fallback_update_redis_job(
                    job_id,
                    status="FAILED",
                    processed=len(matched_payloads) + len(unmatched_payloads),
                    matched=len(matched_payloads),
                    unmatched=len(unmatched_payloads),
                    unmatched_tracks=unmatched_payloads,
                    error_message=f"Worker error: {exc}",
                )
            raise

    async def _report_progress(
        self,
        job_id: str,
        *,
        processed: int,
        matched: int,
        unmatched: int,
    ) -> None:
        url = f"{self._spring_base_url()}/internal/v1/playlists/import/{job_id}/progress"
        body = {
            "processedCount": processed,
            "matchedCount": matched,
            "unmatchedCount": unmatched,
        }
        try:
            response = await self._http.post(
                url,
                json=body,
                headers={"X-Internal-Api-Key": self._settings.internal_api_key},
                timeout=10.0,
            )
            if response.status_code < 300:
                return
            logger.warning(
                "Spring progress callback returned HTTP %d for jobId=%s: %s",
                response.status_code,
                job_id,
                response.text[:200],
            )
        except Exception as exc:
            logger.warning("Spring progress callback failed for jobId=%s: %s", job_id, exc)

        # Fallback: directly update Redis job JSON so polling stays fresh
        await self._fallback_update_redis_job(
            job_id,
            status="PROCESSING",
            processed=processed,
            matched=matched,
            unmatched=unmatched,
        )

    async def _report_complete(
        self,
        job_id: str,
        *,
        status: str,
        matched_tracks: list[dict[str, Any]],
        unmatched_tracks: list[dict[str, Any]],
        error_message: str | None,
    ) -> None:
        url = f"{self._spring_base_url()}/internal/v1/playlists/import/{job_id}/complete"
        body = {
            "status": status,
            "matchedTracks": matched_tracks,
            "unmatchedTracks": unmatched_tracks,
            "errorMessage": error_message,
        }

        last_exc: Exception | None = None
        for attempt in range(1, 4):
            try:
                response = await self._http.post(
                    url,
                    json=body,
                    headers={"X-Internal-Api-Key": self._settings.internal_api_key},
                    timeout=30.0,
                )
                if response.status_code < 300:
                    return
                last_exc = RuntimeError(
                    f"Spring complete callback returned HTTP {response.status_code}: {response.text[:300]}"
                )
            except Exception as exc:
                last_exc = exc

            if attempt < 3:
                backoff = 0.75 * attempt
                logger.warning(
                    "Spring complete callback attempt %d/3 failed for jobId=%s: %s; retrying in %.2fs",
                    attempt,
                    job_id,
                    last_exc,
                    backoff,
                )
                await asyncio.sleep(backoff)

        assert last_exc is not None
        raise last_exc

    async def _fallback_update_redis_job(
        self,
        job_id: str,
        *,
        status: str,
        processed: int,
        matched: int,
        unmatched: int,
        unmatched_tracks: list[dict[str, Any]] | None = None,
        error_message: str | None = None,
    ) -> None:
        job_key = f"sonus:import:{job_id}"
        try:
            existing = await self._redis.get_json(job_key)
            if not isinstance(existing, dict):
                return
            if existing.get("status") in ("COMPLETED", "FAILED"):
                return
            existing["status"] = status
            existing["processedCount"] = processed
            existing["matchedCount"] = matched
            existing["unmatchedCount"] = unmatched
            if unmatched_tracks is not None:
                existing["unmatchedTracks"] = unmatched_tracks
            if error_message is not None:
                existing["errorMessage"] = error_message
            existing["updatedAt"] = datetime.now(timezone.utc).isoformat()
            await self._redis.set_json(job_key, existing, ttl_seconds=24 * 3600)
        except Exception as exc:
            logger.debug("Fallback Redis update failed for %s: %s", job_key, exc)

    def _spring_base_url(self) -> str:
        return self._settings.core_spring_url.rstrip("/")
