from __future__ import annotations

import argparse
import asyncio
import json
import logging
import sys
from collections import Counter
from dataclasses import asdict, dataclass, field
from pathlib import Path
from tempfile import TemporaryDirectory

from app.core.config import get_settings
from app.core.db import Database, TrackRecord
from app.core.redis_client import RedisCache
from app.services.audio_validator import (
    MIN_VALID_AUDIO_BYTES,
    detect_audio_container_from_bytes,
    detect_poisoned_bytes,
    is_hls_content_type,
    validate_audio_file,
)
from app.services.storage import StorageService

logger = logging.getLogger("sonus.clean_poisoned_cache")


@dataclass(slots=True)
class PoisonedTrackEntry:
    trackId: str
    sourceProvider: str
    title: str
    artist: str
    storageKey: str | None
    sizeBytes: int | None
    contentType: str | None
    reason: str
    cleaned: bool


@dataclass(slots=True)
class CacheCleanupReport:
    provider: str
    dryRun: bool
    minBytes: int
    ffprobeEnabled: bool
    scanned: int = 0
    valid: int = 0
    poisoned: int = 0
    cleaned: int = 0
    errors: int = 0
    reasons: dict[str, int] = field(default_factory=dict)
    items: list[PoisonedTrackEntry] = field(default_factory=list)


async def inspect_cached_track(
    track: TrackRecord,
    storage: StorageService,
    *,
    min_bytes: int = MIN_VALID_AUDIO_BYTES,
    run_ffprobe: bool = False,
) -> tuple[bool, str | None, int | None, str | None]:
    """
    Inspects a cached object in R2/MinIO and returns:
    `(is_poisoned, reason, object_size, object_content_type)`.
    Never touches `source_provider == 'LOCAL'`.
    """
    if str(track.source_provider).upper() == "LOCAL":
        return (False, None, track.file_size_bytes, track.mime_type)

    if not track.storage_key or not track.storage_key.strip():
        return (True, "missing_storage_key", 0, track.mime_type)

    head_info = await storage.inspect_object_head(track.storage_key, max_bytes=512)
    if head_info is None:
        return (True, "object_missing_in_storage", 0, track.mime_type)

    size_bytes, content_type, head_bytes = head_info

    if size_bytes < min_bytes:
        return (True, f"file_too_small (<{min_bytes}B)", size_bytes, content_type)

    if is_hls_content_type(content_type):
        return (True, f"hls_content_type ({content_type})", size_bytes, content_type)

    poison_reason = detect_poisoned_bytes(head_bytes)
    if poison_reason is not None:
        return (True, poison_reason, size_bytes, content_type)

    magic = detect_audio_container_from_bytes(head_bytes)
    if magic is None and not run_ffprobe:
        return (True, "unrecognized_audio_magic_bytes", size_bytes, content_type)

    if run_ffprobe:
        with TemporaryDirectory(prefix="sonus-cache-check-") as tmp_dir:
            ext = Path(track.storage_key).suffix or ".bin"
            tmp_file = Path(tmp_dir) / f"{track.id}{ext}"
            await storage.download_file(track.storage_key, tmp_file)
            validation = await validate_audio_file(
                tmp_file,
                expected_mime=content_type or track.mime_type,
                min_bytes=min_bytes,
                run_ffprobe=True,
            )
            if not validation.valid:
                return (
                    True,
                    validation.reason or "ffprobe_validation_failed",
                    size_bytes,
                    content_type,
                )

    return (False, None, size_bytes, content_type)


async def clean_poisoned_cache(
    db: Database,
    storage: StorageService,
    redis_cache: RedisCache | None = None,
    *,
    provider: str = "SOUNDCLOUD",
    min_bytes: int = MIN_VALID_AUDIO_BYTES,
    dry_run: bool = False,
    limit: int | None = None,
    run_ffprobe: bool = False,
) -> CacheCleanupReport:
    normalized_provider = provider.strip().upper()
    report = CacheCleanupReport(
        provider=normalized_provider,
        dryRun=dry_run,
        minBytes=min_bytes,
        ffprobeEnabled=run_ffprobe,
    )
    reason_counts: Counter[str] = Counter()

    tracks = await db.list_cached_tracks_by_provider(provider=normalized_provider, limit=limit)
    logger.info(
        "Scanning %d cached %s track(s) (min_bytes=%d, dry_run=%s, ffprobe=%s)...",
        len(tracks),
        normalized_provider,
        min_bytes,
        dry_run,
        run_ffprobe,
    )

    for track in tracks:
        report.scanned += 1
        try:
            is_poisoned, reason, size_bytes, content_type = await inspect_cached_track(
                track,
                storage,
                min_bytes=min_bytes,
                run_ffprobe=run_ffprobe,
            )
            if not is_poisoned:
                report.valid += 1
                continue

            report.poisoned += 1
            reason_label = reason or "unknown"
            reason_counts[reason_label] += 1

            was_cleaned = False
            if not dry_run:
                if track.storage_key:
                    await storage.delete_object(track.storage_key)
                await db.mark_track_evicted(track.id)
                if redis_cache is not None:
                    try:
                        await redis_cache.delete_resolved_stream(track.id)
                    except Exception as exc:
                        logger.debug("Unable to clear Redis stream cache for %s: %s", track.id, exc)
                was_cleaned = True
                report.cleaned += 1
                logger.info(
                    "Cleaned poisoned cache track %s (%s - %s) key=%s reason=%s size=%s",
                    track.id,
                    track.artist,
                    track.title,
                    track.storage_key,
                    reason_label,
                    size_bytes,
                )
            else:
                logger.info(
                    "[DRY-RUN] Would clean poisoned track %s (%s - %s) key=%s reason=%s size=%s",
                    track.id,
                    track.artist,
                    track.title,
                    track.storage_key,
                    reason_label,
                    size_bytes,
                )

            report.items.append(
                PoisonedTrackEntry(
                    trackId=str(track.id),
                    sourceProvider=str(track.source_provider),
                    title=track.title,
                    artist=track.artist,
                    storageKey=track.storage_key,
                    sizeBytes=size_bytes,
                    contentType=content_type,
                    reason=reason_label,
                    cleaned=was_cleaned,
                )
            )
        except Exception as exc:
            report.errors += 1
            logger.error("Failed inspecting/cleaning track %s (%s): %s", track.id, track.storage_key, exc)

    report.reasons = dict(reason_counts)
    return report


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Scan cached remote audio tracks in R2/MinIO (default: SOUNDCLOUD) and evict "
            "poisoned entries (<16 KB, #EXTM3U HLS manifests, HTML/JSON error pages, or corrupt files)."
        )
    )
    parser.add_argument(
        "--provider",
        default="SOUNDCLOUD",
        choices=["SOUNDCLOUD", "YOUTUBE", "ALL"],
        help="Remote provider to scan (default: SOUNDCLOUD; LOCAL tracks are never modified).",
    )
    parser.add_argument(
        "--min-bytes",
        type=int,
        default=MIN_VALID_AUDIO_BYTES,
        help=f"Minimum valid audio object size in bytes (default: {MIN_VALID_AUDIO_BYTES}).",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Optional max number of cached tracks to inspect.",
    )
    parser.add_argument(
        "--ffprobe",
        action="store_true",
        help="Download each candidate temporarily and run full ffprobe audio-stream verification.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Only report poisoned objects without deleting from R2/MinIO or updating PostgreSQL.",
    )
    return parser.parse_args(argv)


async def _run_cli(args: argparse.Namespace) -> int:
    settings = get_settings()
    db = Database(settings.database_url)
    storage = StorageService(settings)
    redis_cache: RedisCache | None = None

    await db.open()
    try:
        try:
            redis_cache = RedisCache(settings.redis_url)
            await redis_cache.ping()
        except Exception as exc:
            logger.warning("Redis unavailable during cache cleanup (continuing without Redis): %s", exc)
            if redis_cache is not None:
                await redis_cache.close()
                redis_cache = None

        report = await clean_poisoned_cache(
            db=db,
            storage=storage,
            redis_cache=redis_cache,
            provider=args.provider,
            min_bytes=args.min_bytes,
            dry_run=args.dry_run,
            limit=args.limit,
            run_ffprobe=args.ffprobe,
        )
        print(json.dumps(asdict(report), indent=2, ensure_ascii=False))
        return 0 if report.errors == 0 else 1
    finally:
        if redis_cache is not None:
            await redis_cache.close()
        await db.close()


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )
    args = _parse_args(argv)
    return asyncio.run(_run_cli(args))


if __name__ == "__main__":
    sys.exit(main())
