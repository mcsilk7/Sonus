from __future__ import annotations

from unittest.mock import AsyncMock
from uuid import uuid4

import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.recommendations import router as recommendations_router
from app.core.config import Settings, get_settings
from app.core.db import TrackRecord
from app.ml.audio_analyzer import EMBEDDING_DIM
from app.ml.lru_cleaner import LRUCacheCleaner
from app.ml.taste import format_pgvector
from app.models.schemas import (
    AutoplayRequest,
    RecommendationReason,
    SearchTrackResult,
    SourceProvider,
)
from app.services.recommendation_service import (
    ARTIST_DIVERSITY_WINDOW,
    RecommendationService,
    apply_artist_window_diversity,
    normalize_artist_key,
    _ScoredCandidate,
)


def _make_track(
    *,
    title: str,
    artist: str,
    provider: str = "YOUTUBE",
    file_size_bytes: int | None = 1_000_000,
    is_cached: bool = True,
) -> TrackRecord:
    tid = uuid4()
    return TrackRecord(
        id=tid,
        source_provider=provider,
        external_id=f"ext-{tid.hex[:8]}",
        title=title,
        artist=artist,
        album=None,
        duration_ms=210_000,
        cover_url=None,
        source_url=None,
        storage_key=f"tracks/{tid}.webm" if is_cached or provider == "LOCAL" else None,
        mime_type="audio/webm",
        file_size_bytes=file_size_bytes,
        is_cached=is_cached,
    )


def _unit_vec(idx: int) -> np.ndarray:
    v = np.zeros(EMBEDDING_DIM, dtype=np.float32)
    v[idx] = 1.0
    return v


def _build_rec_app(service: RecommendationService) -> FastAPI:
    app = FastAPI()
    app.state.recommendation_service = service
    app.include_router(recommendations_router)
    app.dependency_overrides[get_settings] = lambda: Settings(
        internal_api_key="test-internal-key"
    )
    return app


def test_artist_window_diversity_enforces_max_one_in_five() -> None:
    # 4 tracks by Artist A followed by 5 distinct artists
    candidates = [
        _ScoredCandidate(_make_track(title=f"A-{i}", artist="Artist A"), 0.99 - i * 0.01, RecommendationReason.VECTOR_SIMILARITY)
        for i in range(4)
    ] + [
        _ScoredCandidate(_make_track(title=f"Other-{i}", artist=f"Artist {chr(66 + i)}"), 0.80 - i * 0.01, RecommendationReason.VECTOR_SIMILARITY)
        for i in range(6)
    ]

    selected = apply_artist_window_diversity(candidates, limit=10, window_size=ARTIST_DIVERSITY_WINDOW)
    assert len(selected) >= 7

    # Verify invariant across every sliding window of size 5
    for start in range(len(selected)):
        window = selected[start : start + ARTIST_DIVERSITY_WINDOW]
        artists = [normalize_artist_key(item.track.artist) for item in window]
        assert len(artists) == len(set(artists)), f"Duplicate artist in window {start}: {artists}"


def test_recommendations_endpoints_require_internal_api_key() -> None:
    service = RecommendationService(
        settings=Settings(internal_api_key="test-internal-key"),
        db=AsyncMock(),
        youtube_adapter=AsyncMock(),
    )
    client = TestClient(_build_rec_app(service))

    resp_home = client.get(f"/internal/recommendations/home?user_id={uuid4()}")
    assert resp_home.status_code == 401

    resp_autoplay = client.post(
        "/internal/recommendations/autoplay",
        json={"trackIds": [str(uuid4())]},
    )
    assert resp_autoplay.status_code == 401


@pytest.mark.asyncio
async def test_personalized_home_combines_buckets_and_penalizes_recent_48h() -> None:
    uid = uuid4()
    taste_literal = format_pgvector(_unit_vec(0))

    recent_track = _make_track(title="Played Yesterday", artist="Artist Recent")
    fresh_vector_tracks = [
        _make_track(title=f"Vec {i}", artist=f"Vec Artist {i}") for i in range(8)
    ]
    forgotten_track = _make_track(title="Old Gem", artist="Forgotten Artist", provider="LOCAL")
    discovered_record = _make_track(title="Fresh Discovery", artist="New YT Artist")

    db_mock = AsyncMock()
    db_mock.get_user_taste.return_value = (taste_literal, 5.0)
    db_mock.get_recent_played_track_ids.return_value = {recent_track.id}
    db_mock.find_similar_tracks_by_vector.return_value = [
        (recent_track, 0.99),  # Should be penalized to ~0.3465
        *[(t, 0.90 - i * 0.02) for i, t in enumerate(fresh_vector_tracks)],
    ]
    db_mock.get_recent_liked_tracks.return_value = [fresh_vector_tracks[0]]
    db_mock.get_forgotten_liked_tracks.return_value = [forgotten_track]
    db_mock.upsert_discovered_track.return_value = discovered_record
    db_mock.get_cold_start_popular_tracks.return_value = []

    yt_mock = AsyncMock()
    yt_mock.discover_related.return_value = [
        SearchTrackResult(
            sourceProvider=SourceProvider.YOUTUBE,
            externalId=discovered_record.external_id,
            title=discovered_record.title,
            artist=discovered_record.artist,
            durationMs=discovered_record.duration_ms,
        )
    ]

    service = RecommendationService(settings=Settings(), db=db_mock, youtube_adapter=yt_mock)
    resp = await service.get_home_recommendations(user_id=uid, limit=10)

    assert resp.coldStart is False
    assert len(resp.items) == 10
    reasons = {item.reason for item in resp.items}
    assert RecommendationReason.VECTOR_SIMILARITY in reasons
    assert RecommendationReason.YTMUSIC_DISCOVERY in reasons
    assert RecommendationReason.FORGOTTEN_FAVORITE in reasons

    # The 48h recently played track must rank below fresh higher-scoring vector tracks
    positions = {item.trackId: idx for idx, item in enumerate(resp.items)}
    assert positions[recent_track.id] > positions[fresh_vector_tracks[0].id]


@pytest.mark.asyncio
async def test_cold_start_home_returns_popular_and_ytmusic_discoveries() -> None:
    uid = uuid4()
    popular = [_make_track(title=f"Pop {i}", artist=f"Pop Artist {i}") for i in range(4)]
    discovered = _make_track(title="Chart Hit", artist="Chart Artist")

    db_mock = AsyncMock()
    db_mock.get_user_taste.return_value = (None, 0.0)
    db_mock.get_recent_played_track_ids.return_value = set()
    db_mock.get_cold_start_popular_tracks.return_value = popular
    db_mock.upsert_discovered_track.return_value = discovered

    yt_mock = AsyncMock()
    yt_mock.discover_cold_start.return_value = [
        SearchTrackResult(
            sourceProvider=SourceProvider.YOUTUBE,
            externalId=discovered.external_id,
            title=discovered.title,
            artist=discovered.artist,
            durationMs=discovered.duration_ms,
        )
    ]

    service = RecommendationService(settings=Settings(), db=db_mock, youtube_adapter=yt_mock)
    resp = await service.get_home_recommendations(user_id=uid, limit=5)

    assert resp.coldStart is True
    assert len(resp.items) == 5
    reasons = {item.reason for item in resp.items}
    assert RecommendationReason.COLD_START_POPULAR in reasons
    assert RecommendationReason.COLD_START_DISCOVERY in reasons


@pytest.mark.asyncio
async def test_autoplay_averages_session_vectors_and_excludes_seeds() -> None:
    s1, s2 = uuid4(), uuid4()
    candidates = [_make_track(title=f"Auto {i}", artist=f"Auto Artist {i}") for i in range(5)]

    db_mock = AsyncMock()
    db_mock.get_track_embeddings_by_ids.return_value = [
        (s1, format_pgvector(_unit_vec(0))),
        (s2, format_pgvector(_unit_vec(1))),
    ]
    db_mock.find_similar_tracks_by_vector.return_value = [
        (t, 0.92 - i * 0.03) for i, t in enumerate(candidates)
    ]

    service = RecommendationService(settings=Settings(), db=db_mock, youtube_adapter=AsyncMock())
    resp = await service.get_autoplay_recommendations(
        AutoplayRequest(trackIds=[s1, s2], limit=5)
    )

    assert resp.seedTrackIds == [s1, s2]
    assert len(resp.items) == 5
    assert all(item.reason == RecommendationReason.SESSION_AUTOPLAY for item in resp.items)
    assert all(item.trackId not in {s1, s2} for item in resp.items)


@pytest.mark.asyncio
async def test_lru_cleaner_evicts_oldest_remote_and_never_deletes_local() -> None:
    local_track = _make_track(title="My Vinyl", artist="Local Band", provider="LOCAL", file_size_bytes=500)
    yt_old = _make_track(title="Old YT", artist="YT 1", provider="YOUTUBE", file_size_bytes=600)
    sc_mid = _make_track(title="Mid SC", artist="SC 1", provider="SOUNDCLOUD", file_size_bytes=600)

    db_mock = AsyncMock()
    db_mock.get_cached_remote_total_bytes.return_value = 1200
    # Inject a LOCAL track defensively to prove the Python guard also blocks it
    db_mock.list_lru_eviction_candidates.return_value = [local_track, yt_old, sc_mid]
    db_mock.mark_track_evicted.return_value = True

    storage_mock = AsyncMock()
    settings = Settings(cache_max_size_bytes=700)

    cleaner = LRUCacheCleaner(settings=settings, db=db_mock, storage=storage_mock)
    stats = await cleaner.run_once()

    assert stats.evicted_count == 1
    assert stats.freed_bytes == 600
    assert stats.remaining_bytes == 600
    storage_mock.delete_object.assert_awaited_once_with(yt_old.storage_key)
    db_mock.mark_track_evicted.assert_awaited_once_with(yt_old.id)
