from __future__ import annotations

import argparse
import asyncio
import logging
from uuid import UUID

from app.core.config import get_settings
from app.core.db import Database
from app.core.redis_client import RedisCache
from app.ml.pipeline import MediaMLPipeline
from app.services.storage import StorageService

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("sonus.ml.backfill")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m app.ml.backfill",
        description=(
            "One-shot CLI backfill for LAION-CLAP audio embeddings (tracks.audio_embedding, "
            "bpm, energy) and user taste profiles (users.taste_embedding)."
        ),
    )
    parser.add_argument(
        "--provider",
        choices=["LOCAL", "YOUTUBE", "SOUNDCLOUD", "ALL"],
        default="ALL",
        help="Filter tracks to analyze by source_provider (default: ALL cached/local tracks).",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Optional maximum number of tracks to analyze in this run.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Recompute audio embeddings even for tracks that already have audio_embedding.",
    )
    parser.add_argument(
        "--skip-tracks",
        action="store_true",
        help="Skip track audio analysis and only recompute users.taste_embedding.",
    )
    parser.add_argument(
        "--skip-tastes",
        action="store_true",
        help="Skip user taste profile recomputation and only analyze tracks.",
    )
    parser.add_argument(
        "--user-id",
        type=str,
        default=None,
        help="Optional specific user UUID whose taste_embedding should be recomputed.",
    )
    return parser


async def run_backfill(args: argparse.Namespace) -> int:
    settings = get_settings()
    settings.cache_path

    db = Database(settings.database_url)
    redis_cache = RedisCache(settings.redis_url)
    storage = StorageService(settings)

    await db.open()
    try:
        pipeline = MediaMLPipeline(
            settings=settings,
            db=db,
            redis_cache=redis_cache,
            storage=storage,
        )

        tracks_failed = 0
        if not args.skip_tracks:
            total, analyzed, failed = await pipeline.backfill_tracks(
                provider_filter=args.provider,
                limit=args.limit,
                force=args.force,
            )
            tracks_failed = failed
            logger.info(
                "Track backfill finished: total=%d analyzed=%d failed=%d",
                total,
                analyzed,
                failed,
            )

        if not args.skip_tastes:
            target_uid = UUID(args.user_id) if args.user_id else None
            users_total, users_updated = await pipeline.backfill_user_tastes(user_id=target_uid)
            logger.info(
                "User taste backfill finished: users_scanned=%d users_updated=%d",
                users_total,
                users_updated,
            )

        return 1 if tracks_failed > 0 else 0
    finally:
        await redis_cache.close()
        await db.close()


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    exit_code = asyncio.run(run_backfill(args))
    raise SystemExit(exit_code)


if __name__ == "__main__":
    main()
