from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.core.config import Settings
from app.core.db import TrackRecord
from app.models.schemas import SearchTrackResult, SourceProvider
from app.services.playlist_import_matcher import (
    PlaylistImportMatcher,
    extract_primary_artist,
    normalize_artist,
    normalize_title,
    score_track_candidate,
    strip_diacritics,
)
from app.services.playlist_import_processor import PlaylistImportProcessor


def _make_settings(**overrides: Any) -> Settings:
    defaults: dict[str, Any] = {
        "import_youtube_delay_ms": 0,
        "import_match_cache_ttl_seconds": 86400,
        "import_progress_batch_size": 5,
        "import_match_min_score": 0.62,
        "import_youtube_max_retries": 3,
        "core_spring_url": "http://core-spring:8080",
        "internal_api_key": "test-internal-key",
    }
    defaults.update(overrides)
    return Settings(**defaults)


# -----------------------------------------------------------------------------
# 1. Text Normalization Tests
# -----------------------------------------------------------------------------


def test_strip_diacritics_handles_polish_and_european_characters() -> None:
    assert strip_diacritics("Zażółć gęślą jaźń") == "Zazolc gesla jazn"
    assert strip_diacritics("Dawid Podsiadło") == "Dawid Podsiadlo"
    assert strip_diacritics("Röyksopp & Björk - Straße") == "Royksopp & Bjork - Strasse"


def test_normalize_title_strips_noise_brackets_and_feat() -> None:
    assert (
        normalize_title("Get Lucky (feat. Pharrell Williams) [Official Video]")
        == "get lucky"
    )
    assert (
        normalize_title("Blinding Lights (Official Audio) (Remastered 2020)")
        == "blinding lights"
    )
    assert normalize_title("Małomiasteczkowy [Lyrics] (HD)") == "malomiasteczkowy"
    assert normalize_title("One More Time - Radio Edit") == "one more time"
    assert normalize_title("Starboy feat. Daft Punk") == "starboy"
    # Meaningful musical variants are kept so scoring can detect mismatches
    assert "remix" in normalize_title("Blinding Lights (Chromatics Remix)")
    assert "acoustic" in normalize_title("Everlong (Acoustic)")


def test_normalize_artist_and_primary_artist_extraction() -> None:
    assert normalize_artist("Daft Punk - Topic") == "daft punk"
    assert normalize_artist("Dawid Podsiadło VEVO") == "dawid podsiadlo"
    assert (
        extract_primary_artist("Daft Punk, Pharrell Williams, Nile Rodgers")
        == "daft punk"
    )
    assert extract_primary_artist("The Weeknd; Daft Punk") == "the weeknd"
    assert extract_primary_artist("Kavinsky feat. Lovefoxxx") == "kavinsky"


# -----------------------------------------------------------------------------
# 2. Scoring Algorithm Tests
# -----------------------------------------------------------------------------


def test_score_exact_match_with_close_duration_scores_high() -> None:
    res = score_track_candidate(
        query_title="Get Lucky (feat. Pharrell Williams)",
        query_artist="Daft Punk, Pharrell Williams",
        query_duration_ms=248_000,
        cand_title="Get Lucky (Official Audio)",
        cand_artist="Daft Punk - Topic",
        cand_duration_ms=250_000,
        is_official_song=True,
    )
    assert res.title_score == 1.0
    assert res.artist_score >= 0.9
    assert res.duration_delta_ms == 2_000
    assert res.score >= 0.95


def test_score_prefers_duration_within_10s_over_far_duration() -> None:
    close = score_track_candidate(
        query_title="Nightcall",
        query_artist="Kavinsky",
        query_duration_ms=258_000,
        cand_title="Nightcall",
        cand_artist="Kavinsky",
        cand_duration_ms=264_000,  # +6s (within ±10s)
    )
    far = score_track_candidate(
        query_title="Nightcall",
        query_artist="Kavinsky",
        query_duration_ms=258_000,
        cand_title="Nightcall",
        cand_artist="Kavinsky",
        cand_duration_ms=420_000,  # +162s (extended/loop)
    )
    assert close.score > far.score + 0.15


def test_score_penalizes_unwanted_karaoke_or_slowed_variants() -> None:
    original = score_track_candidate(
        query_title="Blinding Lights",
        query_artist="The Weeknd",
        query_duration_ms=200_000,
        cand_title="Blinding Lights",
        cand_artist="The Weeknd",
        cand_duration_ms=200_000,
    )
    karaoke = score_track_candidate(
        query_title="Blinding Lights",
        query_artist="The Weeknd",
        query_duration_ms=200_000,
        cand_title="Blinding Lights (Karaoke Version)",
        cand_artist="The Weeknd",
        cand_duration_ms=200_000,
    )
    slowed = score_track_candidate(
        query_title="Blinding Lights",
        query_artist="The Weeknd",
        query_duration_ms=200_000,
        cand_title="Blinding Lights (Slowed + Reverb)",
        cand_artist="The Weeknd",
        cand_duration_ms=240_000,
    )
    assert original.score > karaoke.score + 0.20
    assert karaoke.variant_penalty >= 0.25
    assert slowed.score < 0.65


def test_score_rejects_unrelated_artist_or_title() -> None:
    wrong_artist = score_track_candidate(
        query_title="Hello",
        query_artist="Adele",
        query_duration_ms=295_000,
        cand_title="Hello",
        cand_artist="Lionel Richie",
        cand_duration_ms=251_000,
    )
    wrong_title = score_track_candidate(
        query_title="Bohemian Rhapsody",
        query_artist="Queen",
        query_duration_ms=354_000,
        cand_title="We Will Rock You",
        cand_artist="Queen",
        cand_duration_ms=122_000,
    )
    assert wrong_artist.score < 0.50
    assert wrong_title.score < 0.50


def test_score_handles_title_only_m3u_entries() -> None:
    good = score_track_candidate(
        query_title="Instant Crush",
        query_artist="",
        query_duration_ms=337_000,
        cand_title="Instant Crush",
        cand_artist="Daft Punk",
        cand_duration_ms=338_000,
    )
    bad = score_track_candidate(
        query_title="Instant Crush",
        query_artist="",
        query_duration_ms=337_000,
        cand_title="Completely Different Song",
        cand_artist="Daft Punk",
        cand_duration_ms=338_000,
    )
    assert good.score >= 0.90
    assert bad.score < 0.62


# -----------------------------------------------------------------------------
# 3. Matcher Priority, Redis Cache & Retry Tests
# -----------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_matcher_priority_1_db_hit_skips_network() -> None:
    db_track_id = uuid4()
    db_mock = AsyncMock()
    db_mock.find_tracks_for_import_matching.return_value = [
        TrackRecord(
            id=db_track_id,
            source_provider="LOCAL",
            external_id="local-nightcall",
            title="Nightcall",
            artist="Kavinsky",
            album="OutRun",
            duration_ms=258_000,
            cover_url=None,
            source_url=None,
            storage_key="local/nightcall.mp3",
            mime_type="audio/mpeg",
            file_size_bytes=5_000_000,
            is_cached=True,
        )
    ]

    redis_mock = AsyncMock()
    yt_mock = AsyncMock()
    sc_mock = AsyncMock()

    matcher = PlaylistImportMatcher(_make_settings(), db_mock, redis_mock, yt_mock, sc_mock)
    outcome = await matcher.match_track(
        {"index": 0, "title": "Nightcall", "artist": "Kavinsky", "durationMs": 258_400},
        include_soundcloud_fallback=True,
    )

    assert outcome.matched is not None
    assert outcome.matched.track_id == db_track_id
    assert outcome.matched.matched_via == "DB"
    yt_mock.search_ytmusic_songs_only.assert_not_awaited()
    sc_mock.search.assert_not_awaited()


@pytest.mark.asyncio
async def test_matcher_uses_youtube_cache_and_retries_on_429() -> None:
    db_mock = AsyncMock()
    db_mock.find_tracks_for_import_matching.return_value = []

    cache_store: dict[str, Any] = {}
    redis_mock = AsyncMock()
    redis_mock.get_json.side_effect = lambda key: cache_store.get(key)
    redis_mock.set_json.side_effect = lambda key, val, ttl: cache_store.__setitem__(key, val)

    yt_result = SearchTrackResult(
        sourceProvider=SourceProvider.YOUTUBE,
        externalId="4NRXx6U8ABQ",
        title="Blinding Lights",
        artist="The Weeknd",
        album="After Hours",
        durationMs=200_000,
        coverUrl="https://img/blinding.jpg",
        sourceUrl="https://www.youtube.com/watch?v=4NRXx6U8ABQ",
    )
    yt_mock = AsyncMock()
    # First call fails with 429, second succeeds
    yt_mock.search_ytmusic_songs_only.side_effect = [
        RuntimeError("HTTP 429 Too Many Requests"),
        [yt_result],
    ]
    sc_mock = AsyncMock()

    matcher = PlaylistImportMatcher(
        _make_settings(import_youtube_max_retries=2),
        db_mock,
        redis_mock,
        yt_mock,
        sc_mock,
    )

    # First call hits YouTube (with 1 retry) and writes Redis cache
    first = await matcher.match_track(
        {"index": 0, "title": "Blinding Lights", "artist": "The Weeknd", "durationMs": 200_040}
    )
    assert first.matched is not None
    assert first.matched.external_id == "4NRXx6U8ABQ"
    assert first.matched.matched_via == "YOUTUBE"
    assert yt_mock.search_ytmusic_songs_only.await_count == 2

    # Second call for the same track hits Redis cache with ZERO extra YouTube calls
    second = await matcher.match_track(
        {"index": 5, "title": "Blinding Lights (Official Video)", "artist": "The Weeknd", "durationMs": 201_000}
    )
    assert second.matched is not None
    assert second.matched.index == 5
    assert second.matched.matched_via == "YOUTUBE_CACHE"
    assert yt_mock.search_ytmusic_songs_only.await_count == 2


@pytest.mark.asyncio
async def test_matcher_optional_soundcloud_fallback_and_low_confidence() -> None:
    db_mock = AsyncMock()
    db_mock.find_tracks_for_import_matching.return_value = []

    cache_store: dict[str, Any] = {}
    redis_mock = AsyncMock()
    redis_mock.get_json.side_effect = lambda key: cache_store.get(key)
    redis_mock.set_json.side_effect = lambda key, val, ttl: cache_store.__setitem__(key, val)

    # YouTube only returns an unrelated track -> LOW_CONFIDENCE
    yt_mock = AsyncMock()
    yt_mock.search_ytmusic_songs_only.return_value = [
        SearchTrackResult(
            sourceProvider=SourceProvider.YOUTUBE,
            externalId="wrong123",
            title="Unrelated Song",
            artist="Random Band",
            album=None,
            durationMs=180_000,
            coverUrl=None,
            sourceUrl="https://www.youtube.com/watch?v=wrong123",
        )
    ]

    sc_mock = AsyncMock()
    sc_mock.search.return_value = [
        SearchTrackResult(
            sourceProvider=SourceProvider.SOUNDCLOUD,
            externalId="sc-999",
            title="Underground Demo",
            artist="Indie Producer",
            album=None,
            durationMs=195_000,
            coverUrl="https://sc/cover.jpg",
            sourceUrl="https://soundcloud.com/indie/underground-demo",
        )
    ]

    matcher = PlaylistImportMatcher(_make_settings(), db_mock, redis_mock, yt_mock, sc_mock)

    # With fallback disabled -> LOW_CONFIDENCE, SoundCloud not called
    no_sc = await matcher.match_track(
        {"index": 0, "title": "Underground Demo", "artist": "Indie Producer", "durationMs": 195_000},
        include_soundcloud_fallback=False,
    )
    assert no_sc.matched is None
    assert no_sc.unmatched_reason == "LOW_CONFIDENCE"
    sc_mock.search.assert_not_awaited()

    # With fallback enabled -> YouTube miss served from cache, SoundCloud matches!
    with_sc = await matcher.match_track(
        {"index": 0, "title": "Underground Demo", "artist": "Indie Producer", "durationMs": 195_000},
        include_soundcloud_fallback=True,
    )
    assert with_sc.matched is not None
    assert with_sc.matched.source_provider == "SOUNDCLOUD"
    assert with_sc.matched.external_id == "sc-999"
    assert yt_mock.search_ytmusic_songs_only.await_count == 1  # cached miss reused
    assert sc_mock.search.await_count == 1


# -----------------------------------------------------------------------------
# 4. Processor Batch Progress & Error Isolation Tests
# -----------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_processor_isolates_single_track_error_and_reports_progress() -> None:
    job_id = str(uuid4())
    tracks_payload = [
        {"index": i, "title": f"Song {i}", "artist": "Artist", "album": None, "durationMs": 200_000}
        for i in range(6)
    ]

    redis_mock = AsyncMock()
    redis_mock.get_json.return_value = tracks_payload

    matcher_mock = AsyncMock()

    async def _fake_match(entry: dict[str, Any], *, include_soundcloud_fallback: bool = False):
        idx = entry["index"]
        if idx == 2:
            raise RuntimeError("Transient provider crash")
        if idx == 4:
            from app.services.playlist_import_matcher import TrackMatchOutcome

            return TrackMatchOutcome(matched=None, unmatched_reason="NOT_FOUND")
        from app.services.playlist_import_matcher import MatchedTrackResult, TrackMatchOutcome

        return TrackMatchOutcome(
            matched=MatchedTrackResult(
                index=idx,
                track_id=None,
                source_provider="YOUTUBE",
                external_id=f"vid-{idx}",
                title=entry["title"],
                artist=entry["artist"],
                album=None,
                duration_ms=200_000,
                cover_url=None,
                source_url=f"https://www.youtube.com/watch?v=vid-{idx}",
                score=0.95,
                matched_via="YOUTUBE",
            )
        )

    matcher_mock.match_track.side_effect = _fake_match

    http_calls: list[tuple[str, dict[str, Any], dict[str, str]]] = []

    async def _fake_post(url: str, json: dict[str, Any], headers: dict[str, str], timeout: float):
        http_calls.append((url, json, headers))
        resp = MagicMock()
        resp.status_code = 200
        resp.text = "{}"
        return resp

    http_mock = AsyncMock()
    http_mock.post.side_effect = _fake_post

    processor = PlaylistImportProcessor(
        settings=_make_settings(import_progress_batch_size=5),
        redis_cache=redis_mock,
        matcher=matcher_mock,
        http_client=http_mock,
    )

    await processor.process_job(job_id, include_soundcloud_fallback=False)

    progress_calls = [c for c in http_calls if c[0].endswith("/progress")]
    complete_calls = [c for c in http_calls if c[0].endswith("/complete")]

    # Initial (0), after batch of 5 (5), and final track (6)
    assert [c[1]["processedCount"] for c in progress_calls] == [0, 5, 6]
    assert len(complete_calls) == 1

    url, payload, headers = complete_calls[0]
    assert headers["X-Internal-Api-Key"] == "test-internal-key"
    assert payload["status"] == "COMPLETED"
    assert len(payload["matchedTracks"]) == 4
    assert [t["index"] for t in payload["matchedTracks"]] == [0, 1, 3, 5]
    assert payload["unmatchedTracks"] == [
        {"index": 2, "title": "Song 2", "artist": "Artist", "album": None, "reason": "ERROR"},
        {"index": 4, "title": "Song 4", "artist": "Artist", "album": None, "reason": "NOT_FOUND"},
    ]
