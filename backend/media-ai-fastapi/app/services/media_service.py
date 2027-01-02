from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import AsyncIterator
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
from app.services.audio_validator import (
    detect_audio_container_from_bytes,
    detect_poisoned_bytes,
    is_hls_bytes,
    is_hls_content_type,
    is_hls_protocol,
    is_hls_url,
    normalize_audio_mime_type,
    validate_audio_file,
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
        self._cast_mp3_locks: dict[UUID, asyncio.Lock] = {}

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

        ext_hint = Path(track.storage_key).suffix.lstrip(".") or None
        normalized_mime = normalize_audio_mime_type(track.mime_type, ext_hint)
        return PresignResponse(
            trackId=track.id,
            presignedUrl=url,
            storageKey=track.storage_key,
            mimeType=normalized_mime,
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
                resolved_cached = ResolvedStreamInfo.model_validate(cached_data)
                if self.is_hls_stream(resolved_cached) and not resolved_cached.isHls:
                    resolved_cached = resolved_cached.model_copy(
                        update={"isHls": True, "mimeType": "audio/mpeg", "extension": "mp3"}
                    )
                return resolved_cached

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

    @staticmethod
    def is_hls_stream(
        resolved: ResolvedStreamInfo, upstream_content_type: str | None = None
    ) -> bool:
        return bool(
            resolved.isHls
            or is_hls_protocol(resolved.protocol)
            or is_hls_url(resolved.streamUrl)
            or is_hls_content_type(upstream_content_type)
        )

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

    async def open_live_hls_mp3_stream(
        self,
        track: TrackRecord,
        resolved: ResolvedStreamInfo,
        first_chunk_timeout: float = 25.0,
    ) -> AsyncIterator[bytes]:
        """
        Transcodes an HLS (`.m3u8` / `m3u8_native`) audio stream on-the-fly via `ffmpeg`
        into standard CBR 192 kbps MP3 (`audio/mpeg`) and streams chunks directly to the client.
        Simultaneously tees the transcoded MP3 to a temporary file; if playback reaches EOF cleanly,
        validates the file (`>= 16 KB` + magic bytes + `ffprobe`) and persists it to R2/MinIO cache.
        If the client disconnects mid-stream, triggers background caching so subsequent plays and
        Range seeking use the cached MP3 directly.
        """
        cmd = self._build_ffmpeg_url_to_mp3_cmd(resolved.streamUrl, dict(resolved.httpHeaders), "pipe:1")
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        assert proc.stdout is not None
        assert proc.stderr is not None

        try:
            first_chunk = await asyncio.wait_for(
                proc.stdout.read(32768), timeout=first_chunk_timeout
            )
        except asyncio.TimeoutError as exc:
            await self._terminate_process(proc)
            raise MediaResolutionError(
                f"Timed out waiting for ffmpeg HLS transcode start for track {track.id}"
            ) from exc

        if not first_chunk:
            stderr_bytes = await proc.stderr.read()
            await proc.wait()
            err_text = stderr_bytes.decode("utf-8", errors="replace").strip()
            raise MediaResolutionError(
                f"ffmpeg HLS live transcode produced 0 bytes (rc={proc.returncode}): {err_text}"
            )

        poison_reason = detect_poisoned_bytes(first_chunk)
        if poison_reason is not None:
            await self._terminate_process(proc)
            raise MediaResolutionError(
                f"ffmpeg HLS live transcode produced invalid audio header ({poison_reason})"
            )

        should_tee = not track.is_cached and track.source_provider != SourceProvider.LOCAL
        tee_path = (
            self._settings.cache_path / f"{track.id}.live.{id(proc)}.mp3.part"
            if should_tee
            else None
        )

        async def _chunk_generator() -> AsyncIterator[bytes]:
            tee_file = None
            completed_cleanly = False
            try:
                if tee_path is not None:
                    tee_path.parent.mkdir(parents=True, exist_ok=True)
                    tee_file = tee_path.open("wb")
                    tee_file.write(first_chunk)

                yield first_chunk

                while True:
                    chunk = await proc.stdout.read(65536)
                    if not chunk:
                        break
                    if tee_file is not None:
                        tee_file.write(chunk)
                    yield chunk

                stderr_bytes = await proc.stderr.read()
                returncode = await proc.wait()
                if returncode == 0:
                    completed_cleanly = True
                else:
                    err_text = stderr_bytes.decode("utf-8", errors="replace").strip()
                    logger.warning(
                        "ffmpeg HLS live stream exited with rc=%s for track %s: %s",
                        returncode,
                        track.id,
                        err_text,
                    )
            finally:
                if tee_file is not None:
                    try:
                        tee_file.close()
                    except OSError:
                        pass

                if proc.returncode is None:
                    await self._terminate_process(proc)

                if tee_path is not None:
                    if completed_cleanly and tee_path.is_file() and tee_path.stat().st_size > 0:
                        self._schedule_live_cache_finalize(track, tee_path)
                    else:
                        self._safe_unlink(tee_path)
                        if not track.is_cached and track.source_provider != SourceProvider.LOCAL:
                            self.schedule_background_cache(track, resolved)

        return _chunk_generator()

    def _schedule_live_cache_finalize(self, track: TrackRecord, temp_mp3: Path) -> None:
        task = asyncio.create_task(
            self._finalize_live_cached_file(track, temp_mp3),
            name=f"finalize-live-cache-{track.id}",
        )
        self._background_tasks.add(task)
        task.add_done_callback(self._background_tasks.discard)

    async def _finalize_live_cached_file(self, track: TrackRecord, temp_mp3: Path) -> None:
        lock_acquired = False
        try:
            lock_acquired = await self._redis.acquire_cache_lock(
                track.id, self._settings.cache_lock_ttl_seconds
            )
            if not lock_acquired:
                return

            latest = await self._db.get_track_by_id(track.id)
            if latest is None or latest.is_cached:
                return

            await self._validate_and_persist_cached_file(
                track=track,
                local_file=temp_mp3,
                expected_mime="audio/mpeg",
                expected_ext="mp3",
            )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Failed to finalize live-transcoded cache for track %s: %s", track.id, exc)
        finally:
            self._safe_unlink(temp_mp3)
            if lock_acquired:
                try:
                    await self._redis.release_cache_lock(track.id)
                except Exception as exc:
                    logger.warning("Failed to release cache lock for track %s: %s", track.id, exc)

    async def _validate_and_persist_cached_file(
        self,
        track: TrackRecord,
        local_file: Path,
        expected_mime: str | None,
        expected_ext: str | None,
    ) -> bool:
        """
        Validates a downloaded/transcoded audio file before uploading to R2/MinIO
        and marking `is_cached = TRUE`. Never allows poisoned, tiny, or non-audio
        files into object storage.
        """
        validation = await validate_audio_file(
            local_file,
            expected_mime=expected_mime,
            expected_ext=expected_ext,
            run_ffprobe=True,
        )
        if not validation.valid:
            logger.warning(
                "Refusing to cache invalid audio for track %s (%s:%s): reason=%s size=%d",
                track.id,
                track.source_provider,
                track.external_id,
                validation.reason,
                validation.size_bytes,
            )
            return False

        storage_key = f"tracks/{track.id}.{validation.extension}"
        await self._storage.upload_file(local_file, storage_key, validation.mime_type)
        await self._db.mark_track_cached(
            track_id=track.id,
            storage_key=storage_key,
            mime_type=validation.mime_type,
            file_size_bytes=validation.size_bytes,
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
            "Cached validated track %s (%s:%s) to object storage key=%s mime=%s (%d bytes)",
            track.id,
            track.source_provider,
            track.external_id,
            storage_key,
            validation.mime_type,
            validation.size_bytes,
        )
        return True

    async def _cache_track_worker(
        self, track: TrackRecord, resolved: ResolvedStreamInfo
    ) -> None:
        lock_acquired = await self._redis.acquire_cache_lock(
            track.id, self._settings.cache_lock_ttl_seconds
        )
        if not lock_acquired:
            logger.debug("Cache job already running for track %s", track.id)
            return

        ext = resolved.extension.lstrip(".") or "mp3"
        temp_file = self._settings.cache_path / f"{track.id}.{ext}.part"

        try:
            latest = await self._db.get_track_by_id(track.id)
            if latest is None or latest.is_cached:
                return

            headers = dict(resolved.httpHeaders)
            if self.is_hls_stream(resolved):
                ext = "mp3"
                temp_file = self._settings.cache_path / f"{track.id}.mp3.part"
                await self._transcode_url_to_mp3(resolved.streamUrl, headers, temp_file)
                upload_mime = "audio/mpeg"
            else:
                total_bytes, upstream_ct = await self._download_to_file(
                    resolved.streamUrl, headers, temp_file
                )
                upload_mime = normalize_audio_mime_type(
                    upstream_ct or resolved.mimeType, ext
                )
                if total_bytes > 0 and (
                    is_hls_content_type(upstream_ct) or self._is_hls_playlist_file(temp_file)
                ):
                    # Upstream returned an M3U8 playlist despite progressive URL metadata
                    self._safe_unlink(temp_file)
                    ext = "mp3"
                    temp_file = self._settings.cache_path / f"{track.id}.mp3.part"
                    await self._transcode_url_to_mp3(resolved.streamUrl, headers, temp_file)
                    upload_mime = "audio/mpeg"

            await self._validate_and_persist_cached_file(
                track=track,
                local_file=temp_file,
                expected_mime=upload_mime,
                expected_ext=ext,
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
    ) -> tuple[int, str | None]:
        total = 0
        destination.parent.mkdir(parents=True, exist_ok=True)
        async with self._http_client.stream("GET", url, headers=headers) as response:
            response.raise_for_status()
            content_type = response.headers.get("Content-Type")
            with destination.open("wb") as file_obj:
                async for chunk in response.aiter_bytes(chunk_size=65536):
                    file_obj.write(chunk)
                    total += len(chunk)
        return total, content_type

    async def ensure_cast_mp3_file(self, track: TrackRecord) -> Path:
        """
        Ensures a TV/Cast-compatible CBR 192kbps MP3 file exists on local fast cache
        for exact Content-Length and HTTP Range (206) seeking on Chromecast & DLNA TVs.
        - If the track is already cached/LOCAL in S3 as audio/mpeg (.mp3), copies directly without transcoding.
        - Otherwise transcodes cleanly via ffmpeg (libmp3lame, 192k, 44.1kHz stereo).
        """
        cast_dir = self._settings.cache_path / "cast-mp3"
        cast_dir.mkdir(parents=True, exist_ok=True)
        target_path = cast_dir / f"{track.id}.mp3"

        if target_path.is_file() and target_path.stat().st_size > 0:
            try:
                target_path.touch()
            except OSError:
                pass
            return target_path

        lock = self._cast_mp3_locks.setdefault(track.id, asyncio.Lock())
        async with lock:
            if target_path.is_file() and target_path.stat().st_size > 0:
                return target_path

            tmp_src = cast_dir / f"{track.id}.src.part"
            tmp_out = cast_dir / f"{track.id}.mp3.part"
            try:
                is_stored = bool(
                    track.storage_key
                    and (track.source_provider == SourceProvider.LOCAL or track.is_cached)
                )
                is_already_mp3 = bool(
                    (track.mime_type and "mpeg" in track.mime_type.lower())
                    or (track.storage_key and track.storage_key.lower().endswith(".mp3"))
                )

                prepared_from_storage = False
                if is_stored and track.storage_key:
                    try:
                        await self._storage.download_file(track.storage_key, tmp_src)
                        if (
                            tmp_src.is_file()
                            and tmp_src.stat().st_size > 0
                            and not self._is_hls_playlist_file(tmp_src)
                            and detect_poisoned_bytes(tmp_src.read_bytes()[:512]) is None
                        ):
                            if is_already_mp3 and self._is_valid_mp3_file(tmp_src):
                                tmp_src.replace(target_path)
                                self._prune_cast_mp3_dir(cast_dir, keep_max=15)
                                return target_path
                            await self._transcode_to_mp3(tmp_src, tmp_out)
                            prepared_from_storage = tmp_out.is_file() and tmp_out.stat().st_size > 0
                        else:
                            logger.warning(
                                "Cached object for track %s is empty, poisoned, or an HLS playlist; falling back to fresh upstream resolve",
                                track.id,
                            )
                    except Exception as exc:
                        logger.warning(
                            "Failed to prepare Cast MP3 from cached storage for track %s (%s); falling back to upstream",
                            track.id,
                            exc,
                        )
                    finally:
                        self._safe_unlink(tmp_src)

                if not prepared_from_storage:
                    if track.source_provider == SourceProvider.LOCAL:
                        raise MediaResolutionError("Failed to read LOCAL audio file for Cast")

                    last_err: Exception | None = None
                    for force_refresh in (False, True):
                        self._safe_unlink(tmp_src)
                        self._safe_unlink(tmp_out)
                        try:
                            resolved = await self.resolve_stream(track, force_refresh=force_refresh)
                            if not track.is_cached:
                                self.schedule_background_cache(track, resolved)

                            headers = dict(resolved.httpHeaders)
                            if self.is_hls_stream(resolved):
                                await self._transcode_url_to_mp3(resolved.streamUrl, headers, tmp_out)
                            else:
                                total, upstream_ct = await self._download_to_file(
                                    resolved.streamUrl, headers, tmp_src
                                )
                                if total <= 0:
                                    raise MediaResolutionError("Upstream audio stream returned 0 bytes for Cast")
                                if is_hls_content_type(upstream_ct) or self._is_hls_playlist_file(tmp_src):
                                    self._safe_unlink(tmp_src)
                                    await self._transcode_url_to_mp3(
                                        resolved.streamUrl, headers, tmp_out
                                    )
                                elif "mpeg" in (resolved.mimeType or "").lower() and self._is_valid_mp3_file(tmp_src):
                                    tmp_src.replace(target_path)
                                    self._prune_cast_mp3_dir(cast_dir, keep_max=15)
                                    return target_path
                                else:
                                    await self._transcode_to_mp3(tmp_src, tmp_out)

                            if tmp_out.is_file() and tmp_out.stat().st_size > 0:
                                last_err = None
                                break
                            raise MediaResolutionError("ffmpeg produced an empty MP3 file for Cast")
                        except Exception as exc:
                            last_err = exc
                            logger.warning(
                                "Cast MP3 preparation attempt (force_refresh=%s) failed for track %s: %s",
                                force_refresh,
                                track.id,
                                exc,
                            )

                    if last_err is not None:
                        raise MediaResolutionError(
                            f"Failed to prepare Cast MP3 stream: {last_err}"
                        ) from last_err

                if not tmp_out.is_file() or tmp_out.stat().st_size <= 0:
                    raise MediaResolutionError("ffmpeg produced an empty MP3 file for Cast")

                tmp_out.replace(target_path)
                self._prune_cast_mp3_dir(cast_dir, keep_max=15)
                return target_path
            finally:
                self._safe_unlink(tmp_src)
                self._safe_unlink(tmp_out)

    @staticmethod
    def _build_ffmpeg_url_to_mp3_cmd(
        url: str, headers: dict[str, str], output_target: str
    ) -> list[str]:
        cmd: list[str] = [
            "ffmpeg",
            "-y",
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "file,http,https,tcp,tls,crypto",
        ]
        if headers:
            header_blob = "".join(f"{k}: {v}\r\n" for k, v in headers.items() if k and v)
            if header_blob:
                cmd.extend(["-headers", header_blob])
        cmd.extend(
            [
                "-i",
                url,
                "-vn",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "192k",
                "-ar",
                "44100",
                "-ac",
                "2",
                "-f",
                "mp3",
                output_target,
            ]
        )
        return cmd

    async def _transcode_url_to_mp3(
        self, url: str, headers: dict[str, str], dst_path: Path
    ) -> None:
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        cmd = self._build_ffmpeg_url_to_mp3_cmd(url, headers, str(dst_path))
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.PIPE,
        )
        _, stderr_bytes = await proc.communicate()
        if proc.returncode != 0:
            err_text = stderr_bytes.decode("utf-8", errors="replace").strip()
            logger.error("ffmpeg URL/HLS MP3 transcode failed (rc=%s): %s", proc.returncode, err_text)
            raise MediaResolutionError(f"Failed to transcode HLS/URL audio for Cast: {err_text}")

    @staticmethod
    async def _terminate_process(proc: asyncio.subprocess.Process) -> None:
        if proc.returncode is not None:
            return
        try:
            proc.terminate()
            await asyncio.wait_for(proc.wait(), timeout=3.0)
        except asyncio.TimeoutError:
            try:
                proc.kill()
                await proc.wait()
            except ProcessLookupError:
                pass
        except ProcessLookupError:
            pass

    @staticmethod
    def _is_hls_url(url: str) -> bool:
        return is_hls_url(url)

    @staticmethod
    def _is_hls_playlist_file(path: Path) -> bool:
        try:
            with path.open("rb") as f:
                head = f.read(128)
            return is_hls_bytes(head)
        except OSError:
            return False

    @staticmethod
    def _is_valid_mp3_file(path: Path) -> bool:
        try:
            if path.stat().st_size < 1024:
                return False
            with path.open("rb") as f:
                head = f.read(64)
            detected = detect_audio_container_from_bytes(head)
            return detected is not None and detected[0] == "audio/mpeg"
        except OSError:
            return False

    async def _transcode_to_mp3(self, src_path: Path, dst_path: Path) -> None:
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        proc = await asyncio.create_subprocess_exec(
            "ffmpeg",
            "-y",
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(src_path),
            "-vn",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-f",
            "mp3",
            str(dst_path),
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.PIPE,
        )
        _, stderr_bytes = await proc.communicate()
        if proc.returncode != 0:
            err_text = stderr_bytes.decode("utf-8", errors="replace").strip()
            logger.error("ffmpeg MP3 transcode failed (rc=%s): %s", proc.returncode, err_text)
            raise MediaResolutionError(f"Failed to transcode audio for Cast: {err_text}")

    @staticmethod
    def _prune_cast_mp3_dir(cast_dir: Path, keep_max: int = 15) -> None:
        try:
            mp3_files = sorted(
                (p for p in cast_dir.glob("*.mp3") if p.is_file()),
                key=lambda p: p.stat().st_mtime,
                reverse=True,
            )
            for stale in mp3_files[keep_max:]:
                try:
                    stale.unlink()
                except OSError:
                    pass
        except OSError:
            pass

    @staticmethod
    def _safe_unlink(path: Path) -> None:
        try:
            if path.exists():
                path.unlink()
        except OSError:
            pass
