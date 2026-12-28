from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import AsyncIterator

import httpx
from fastapi import FastAPI, Request

from app.adapters import LocalAdapter, SoundCloudAdapter, YouTubeAdapter
from app.api.internal import router as internal_router
from app.api.metadata import router as metadata_router
from app.api.recommendations import router as recommendations_router
from app.core.config import get_settings
from app.core.db import Database
from app.core.redis_client import RedisCache
from app.models.schemas import SourceProvider
from app.services.media_service import MediaService
from app.services.metadata_service import MetadataService
from app.services.recommendation_service import RecommendationService
from app.services.storage import StorageService

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    settings.cache_path  # Ensure cache directory exists

    db = Database(settings.database_url)
    await db.open()

    redis_cache = RedisCache(settings.redis_url)
    storage = StorageService(settings)
    await storage.ensure_bucket_exists()

    http_client = httpx.AsyncClient(
        follow_redirects=True,
        timeout=httpx.Timeout(connect=10.0, read=60.0, write=30.0, pool=10.0),
        limits=httpx.Limits(max_connections=100, max_keepalive_connections=20),
    )

    youtube_adapter = YouTubeAdapter(settings=settings)
    adapters = {
        SourceProvider.YOUTUBE: youtube_adapter,
        SourceProvider.SOUNDCLOUD: SoundCloudAdapter(),
        SourceProvider.LOCAL: LocalAdapter(db),
    }

    media_service = MediaService(
        settings=settings,
        db=db,
        redis_cache=redis_cache,
        storage=storage,
        adapters=adapters,
        http_client=http_client,
    )
    recommendation_service = RecommendationService(
        settings=settings,
        db=db,
        youtube_adapter=youtube_adapter,
    )
    metadata_service = MetadataService(
        settings=settings,
        redis_cache=redis_cache,
        youtube_adapter=youtube_adapter,
    )

    app.state.db = db
    app.state.redis_cache = redis_cache
    app.state.storage = storage
    app.state.http_client = http_client
    app.state.media_service = media_service
    app.state.recommendation_service = recommendation_service
    app.state.metadata_service = metadata_service

    logger.info("Sonus Media & AI FastAPI service started (env=%s)", settings.app_env)
    try:
        yield
    finally:
        await media_service.shutdown()
        await http_client.aclose()
        await redis_cache.close()
        await db.close()
        logger.info("Sonus Media & AI FastAPI service stopped")


def create_app() -> FastAPI:
    app = FastAPI(
        title="Sonus Media & AI Engine (Internal)",
        version="1.1.0",
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )

    @app.get("/health", tags=["health"])
    async def health(request: Request) -> dict[str, str]:
        db_ok = await request.app.state.db.ping()
        redis_ok = await request.app.state.redis_cache.ping()
        return {
            "status": "UP" if (db_ok and redis_ok) else "DEGRADED",
            "database": "UP" if db_ok else "DOWN",
            "redis": "UP" if redis_ok else "DOWN",
        }

    app.include_router(internal_router)
    app.include_router(recommendations_router)
    app.include_router(metadata_router)
    return app


app = create_app()
