from __future__ import annotations

from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.adapters.base import MediaProviderAdapter, guess_audio_mime_type, parse_duration_ms
from app.api.internal import router as internal_router
from app.core.config import Settings, get_settings
from app.core.db import TrackRecord
from app.models.schemas import ResolvedStreamInfo, SearchTrackResult, SourceProvider
from app.services.media_service import MediaService


class FakeAdapter(MediaProviderAdapter):
    def __init__(
        self,
        provider: SourceProvider,
        results: list[SearchTrackResult] | None = None,
        should_fail: bool = False,
    ) -> None:
        self._provider = provider
        self._results = results or []
        self._should_fail = should_fail

    @property
    def provider(self) -> SourceProvider:
        return self._provider

    async def search(self, query: str, limit: int) -> list[SearchTrackResult]:
        if self._should_fail:
            raise RuntimeError(f"{self._provider} unavailable")
        return self._results[:limit]

    async def resolve_stream(
        self, external_id: str, source_url: str | None = None
    ) -> ResolvedStreamInfo:
        return ResolvedStreamInfo(
            streamUrl="https://cdn.example.com/audio.webm",
            mimeType="audio/webm",
            extension="webm",
            contentLength=1024,
            httpHeaders={},
        )


def _build_test_app(media_service: MediaService) -> FastAPI:
    app = FastAPI()
    app.state.media_service = media_service
    app.state.http_client = httpx.AsyncClient()
    app.include_router(internal_router)
    app.dependency_overrides[get_settings] = lambda: Settings(
        internal_api_key="test-internal-key"
    )
    return app


def test_parse_duration_and_mime_helpers() -> None:
    assert parse_duration_ms("3:45") == 225_000
    assert parse_duration_ms("1:02:03") == 3_723_000
    assert parse_duration_ms(180.5) == 180_500
    assert parse_duration_ms(None) == 0
    assert guess_audio_mime_type("webm") == "audio/webm"
    assert guess_audio_mime_type("m4a") == "audio/mp4"
    assert guess_audio_mime_type("mp3") == "audio/mpeg"


def test_internal_api_key_is_enforced() -> None:
    settings = Settings(internal_api_key="test-internal-key")
    service = MediaService(
        settings=settings,
        db=AsyncMock(),
        redis_cache=AsyncMock(),
        storage=AsyncMock(),
        adapters={},
        http_client=AsyncMock(),
    )
    client = TestClient(_build_test_app(service))

    resp = client.get("/internal/v1/search?q=daft")
    assert resp.status_code == 401

    resp_bad = client.get(
        "/internal/v1/search?q=daft",
        headers={"X-Internal-Api-Key": "wrong"},
    )
    assert resp_bad.status_code == 401


def test_unified_search_aggregates_providers_and_degrades_gracefully() -> None:
    settings = Settings(internal_api_key="test-internal-key")
    yt_result = SearchTrackResult(
        sourceProvider=SourceProvider.YOUTUBE,
        externalId="yt123",
        title="Around the World",
        artist="Daft Punk",
        durationMs=429_000,
        sourceUrl="https://www.youtube.com/watch?v=yt123",
    )
    local_result = SearchTrackResult(
        trackId=uuid4(),
        sourceProvider=SourceProvider.LOCAL,
        externalId="sha256-abc",
        title="Around the World (Vinyl Rip)",
        artist="Daft Punk",
        durationMs=430_000,
    )

    service = MediaService(
        settings=settings,
        db=AsyncMock(),
        redis_cache=AsyncMock(),
        storage=AsyncMock(),
        adapters={
            SourceProvider.YOUTUBE: FakeAdapter(SourceProvider.YOUTUBE, [yt_result]),
            SourceProvider.SOUNDCLOUD: FakeAdapter(SourceProvider.SOUNDCLOUD, should_fail=True),
            SourceProvider.LOCAL: FakeAdapter(SourceProvider.LOCAL, [local_result]),
        },
        http_client=AsyncMock(),
    )

    client = TestClient(_build_test_app(service))
    resp = client.get(
        "/internal/v1/search?q=daft+punk&providers=YOUTUBE&providers=SOUNDCLOUD&providers=LOCAL&limit=5",
        headers={"X-Internal-Api-Key": "test-internal-key"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["results"]) == 2
    assert "SOUNDCLOUD" in body["providerErrors"]
    assert {item["sourceProvider"] for item in body["results"]} == {"YOUTUBE", "LOCAL"}


def test_presign_endpoint_returns_presigned_url_for_cached_track() -> None:
    track_id = uuid4()
    db_mock = AsyncMock()
    db_mock.get_track_by_id.return_value = TrackRecord(
        id=track_id,
        source_provider="YOUTUBE",
        external_id="yt123",
        title="Test",
        artist="Artist",
        album=None,
        duration_ms=120_000,
        cover_url=None,
        source_url="https://www.youtube.com/watch?v=yt123",
        storage_key=f"tracks/{track_id}.webm",
        mime_type="audio/webm",
        file_size_bytes=2048,
        is_cached=True,
    )

    storage_mock = AsyncMock()
    storage_mock.generate_presigned_url.return_value = (
        f"http://localhost:9000/sonus-audio/tracks/{track_id}.webm?sig=abc",
        3600,
    )

    service = MediaService(
        settings=Settings(internal_api_key="test-internal-key"),
        db=db_mock,
        redis_cache=AsyncMock(),
        storage=storage_mock,
        adapters={},
        http_client=AsyncMock(),
    )

    client = TestClient(_build_test_app(service))
    resp = client.get(
        f"/internal/v1/media/{track_id}/presign",
        headers={"X-Internal-Api-Key": "test-internal-key"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["trackId"] == str(track_id)
    assert data["presignedUrl"].startswith("http://localhost:9000/")
    assert data["expiresInSeconds"] == 3600
