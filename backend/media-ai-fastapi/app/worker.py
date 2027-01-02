from __future__ import annotations

import asyncio
import logging
import os
import signal
import socket
from uuid import UUID

import httpx

from app.adapters.soundcloud import SoundCloudAdapter
from app.adapters.youtube import YouTubeAdapter
from app.core.config import Settings, get_settings
from app.core.db import Database
from app.core.redis_client import RedisCache
from app.ml.lru_cleaner import LRUCacheCleaner
from app.ml.pipeline import MediaMLPipeline
from app.services.playlist_import_matcher import PlaylistImportMatcher
from app.services.playlist_import_processor import PlaylistImportProcessor
from app.services.storage import StorageService

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("sonus.ml.worker")


def _parse_bool(raw: str | None) -> bool:
    if raw is None:
        return False
    return raw.strip().lower() in ("true", "1", "yes")


class SonusMLWorker:
    """
    Standalone Redis Streams consumer & maintenance worker for Sonus.
    1. Consumes TRACK_PLAYED, TRACK_LIKED, and TRACK_CACHED events from `sonus:events`
       via Redis Consumer Group (`sonus-ml-group`).
    2. Consumes PLAYLIST_IMPORT jobs from `sonus:playlist-imports`
       via Redis Consumer Group (`sonus-import-group`) in a concurrent loop.
    3. Periodically runs LRUCacheCleaner to enforce CACHE_MAX_SIZE_BYTES on non-LOCAL tracks.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._consumer_name = (
            settings.redis_consumer_name.strip()
            or f"worker-{socket.gethostname()}-{os.getpid()}"
        )
        self._stop_event = asyncio.Event()
        self._db = Database(settings.database_url)
        self._redis = RedisCache(settings.redis_url)
        self._storage = StorageService(settings)
        self._http_client = httpx.AsyncClient()
        self._pipeline = MediaMLPipeline(
            settings=settings,
            db=self._db,
            redis_cache=self._redis,
            storage=self._storage,
        )
        self._lru_cleaner = LRUCacheCleaner(
            settings=settings,
            db=self._db,
            storage=self._storage,
        )
        self._import_matcher = PlaylistImportMatcher(
            settings=settings,
            db=self._db,
            redis_cache=self._redis,
            youtube_adapter=YouTubeAdapter(settings),
            soundcloud_adapter=SoundCloudAdapter(),
        )
        self._import_processor = PlaylistImportProcessor(
            settings=settings,
            redis_cache=self._redis,
            matcher=self._import_matcher,
            http_client=self._http_client,
        )

    def request_shutdown(self) -> None:
        if not self._stop_event.is_set():
            logger.info("Shutdown signal received; finishing current message...")
            self._stop_event.set()

    async def run(self) -> None:
        self._settings.cache_path
        await self._db.open()
        await self._storage.ensure_bucket_exists()
        await self._redis.ensure_consumer_group(
            self._settings.redis_events_stream,
            self._settings.redis_consumer_group,
        )
        await self._redis.ensure_consumer_group(
            self._settings.redis_playlist_imports_stream,
            self._settings.redis_import_consumer_group,
        )

        logger.info(
            "Sonus Worker started (ml_stream=%s/%s, import_stream=%s/%s, consumer=%s, model=%s, device=%s, lru_interval=%ds, cache_max=%dB)",
            self._settings.redis_events_stream,
            self._settings.redis_consumer_group,
            self._settings.redis_playlist_imports_stream,
            self._settings.redis_import_consumer_group,
            self._consumer_name,
            self._settings.clap_model_id,
            self._settings.ml_device,
            self._settings.lru_cleaner_interval_seconds,
            self._settings.cache_max_size_bytes,
        )

        lru_task = asyncio.create_task(self._lru_cleaner_loop(), name="lru-cache-cleaner")
        import_task = asyncio.create_task(self._import_stream_runner(), name="playlist-import-consumer")

        try:
            await self._drain_pending_messages()
            await self._consume_loop()
        finally:
            lru_task.cancel()
            import_task.cancel()
            await asyncio.gather(lru_task, import_task, return_exceptions=True)
            await self._http_client.aclose()
            await self._redis.close()
            await self._db.close()
            logger.info("Sonus Worker stopped cleanly")

    async def _lru_cleaner_loop(self) -> None:
        interval = max(10, int(self._settings.lru_cleaner_interval_seconds))
        while not self._stop_event.is_set():
            try:
                await self._lru_cleaner.run_once()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("Periodic LRU cache cleaner failed: %s", exc)

            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=interval)
            except asyncio.TimeoutError:
                continue

    # -------------------------------------------------------------------------
    # ML Events Consumer (`sonus:events`)
    # -------------------------------------------------------------------------

    async def _drain_pending_messages(self) -> None:
        while not self._stop_event.is_set():
            pending = await self._redis.read_group_messages(
                stream_key=self._settings.redis_events_stream,
                group_name=self._settings.redis_consumer_group,
                consumer_name=self._consumer_name,
                stream_id="0",
                count=self._settings.worker_batch_size,
                block_ms=None,
            )
            if not pending:
                return
            logger.info("Replaying %d pending ML stream message(s)", len(pending))
            for message_id, fields in pending:
                await self._handle_message(message_id, fields)
                if self._stop_event.is_set():
                    return

    async def _consume_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                messages = await self._redis.read_group_messages(
                    stream_key=self._settings.redis_events_stream,
                    group_name=self._settings.redis_consumer_group,
                    consumer_name=self._consumer_name,
                    stream_id=">",
                    count=self._settings.worker_batch_size,
                    block_ms=self._settings.worker_block_ms,
                )
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.error("Error reading Redis Stream '%s': %s", self._settings.redis_events_stream, exc)
                await asyncio.sleep(2.0)
                continue

            for message_id, fields in messages:
                await self._handle_message(message_id, fields)
                if self._stop_event.is_set():
                    break

    async def _handle_message(self, message_id: str, fields: dict[str, str]) -> None:
        event_type = fields.get("eventType", "").strip().upper()
        try:
            if event_type == "TRACK_PLAYED":
                user_id = UUID(fields["userId"])
                track_id = UUID(fields["trackId"])
                completed = _parse_bool(fields.get("completed"))
                skipped = _parse_bool(fields.get("skipped"))
                await self._pipeline.handle_track_played(
                    user_id=user_id,
                    track_id=track_id,
                    completed=completed,
                    skipped=skipped,
                )
            elif event_type == "TRACK_LIKED":
                user_id = UUID(fields["userId"])
                track_id = UUID(fields["trackId"])
                await self._pipeline.handle_track_liked(user_id=user_id, track_id=track_id)
            elif event_type == "TRACK_CACHED":
                track_id = UUID(fields["trackId"])
                await self._pipeline.handle_track_cached(track_id=track_id)
            else:
                logger.debug("Ignoring unrecognized eventType='%s' (id=%s)", event_type, message_id)

            await self._redis.ack_message(
                self._settings.redis_events_stream,
                self._settings.redis_consumer_group,
                message_id,
            )
        except (KeyError, ValueError) as exc:
            logger.warning(
                "Malformed stream message id=%s eventType=%s (%s); acknowledging to prevent poison pill",
                message_id,
                event_type,
                exc,
            )
            await self._redis.ack_message(
                self._settings.redis_events_stream,
                self._settings.redis_consumer_group,
                message_id,
            )
        except Exception as exc:
            logger.exception(
                "Failed to process message id=%s eventType=%s: %s (left pending for retry)",
                message_id,
                event_type,
                exc,
            )

    # -------------------------------------------------------------------------
    # Playlist Imports Consumer (`sonus:playlist-imports`)
    # -------------------------------------------------------------------------

    async def _import_stream_runner(self) -> None:
        try:
            await self._drain_pending_import_messages()
            await self._import_consume_loop()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("Playlist import consumer loop terminated unexpectedly: %s", exc)

    async def _drain_pending_import_messages(self) -> None:
        while not self._stop_event.is_set():
            pending = await self._redis.read_group_messages(
                stream_key=self._settings.redis_playlist_imports_stream,
                group_name=self._settings.redis_import_consumer_group,
                consumer_name=self._consumer_name,
                stream_id="0",
                count=2,
                block_ms=None,
            )
            if not pending:
                return
            logger.info("Replaying %d pending playlist import job(s)", len(pending))
            for message_id, fields in pending:
                await self._handle_import_message(message_id, fields)
                if self._stop_event.is_set():
                    return

    async def _import_consume_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                messages = await self._redis.read_group_messages(
                    stream_key=self._settings.redis_playlist_imports_stream,
                    group_name=self._settings.redis_import_consumer_group,
                    consumer_name=self._consumer_name,
                    stream_id=">",
                    count=1,
                    block_ms=self._settings.worker_block_ms,
                )
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.error(
                    "Error reading Redis Stream '%s': %s",
                    self._settings.redis_playlist_imports_stream,
                    exc,
                )
                await asyncio.sleep(2.0)
                continue

            for message_id, fields in messages:
                await self._handle_import_message(message_id, fields)
                if self._stop_event.is_set():
                    break

    async def _handle_import_message(self, message_id: str, fields: dict[str, str]) -> None:
        event_type = fields.get("eventType", "").strip().upper()
        try:
            if event_type != "PLAYLIST_IMPORT":
                logger.debug("Ignoring unrecognized import stream eventType='%s' (id=%s)", event_type, message_id)
                await self._redis.ack_message(
                    self._settings.redis_playlist_imports_stream,
                    self._settings.redis_import_consumer_group,
                    message_id,
                )
                return

            job_id = str(UUID(fields["jobId"]))
            include_sc = _parse_bool(fields.get("includeSoundCloudFallback"))
            await self._import_processor.process_job(
                job_id,
                include_soundcloud_fallback=include_sc,
            )
            await self._redis.ack_message(
                self._settings.redis_playlist_imports_stream,
                self._settings.redis_import_consumer_group,
                message_id,
            )
        except (KeyError, ValueError) as exc:
            logger.warning(
                "Malformed import message id=%s (%s); acknowledging to prevent poison pill",
                message_id,
                exc,
            )
            await self._redis.ack_message(
                self._settings.redis_playlist_imports_stream,
                self._settings.redis_import_consumer_group,
                message_id,
            )
        except Exception as exc:
            logger.exception(
                "Failed to process import message id=%s: %s (acknowledging to avoid infinite crash loop)",
                message_id,
                exc,
            )
            await self._redis.ack_message(
                self._settings.redis_playlist_imports_stream,
                self._settings.redis_import_consumer_group,
                message_id,
            )


async def _main() -> None:
    settings = get_settings()
    worker = SonusMLWorker(settings)

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, worker.request_shutdown)
        except NotImplementedError:
            pass

    await worker.run()


if __name__ == "__main__":
    asyncio.run(_main())
