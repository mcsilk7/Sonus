from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.metadata import router as metadata_router
from app.core.config import Settings
from app.services.metadata_service import MetadataService


class InMemoryRedisCache:
    """Fake async Redis cache recording exact TTLs for verification."""

    def __init__(self) -> None:
        self.store: dict[str, Any] = {}
        self.ttls: dict[str, int] = {}

    async def get_json(self, key: str) -> Any | None:
        return self.store.get(key)

    async def set_json(self, key: str, value: Any, ttl_seconds: int) -> None:
        self.store[key] = value
        self.ttls[key] = ttl_seconds


def _build_test_client(service: MetadataService) -> TestClient:
    app = FastAPI()
    app.state.metadata_service = service
    app.include_router(metadata_router)
    return TestClient(app)


def test_metadata_endpoints_require_internal_api_key() -> None:
    settings = Settings()
    service = MetadataService(settings, InMemoryRedisCache(), AsyncMock())  # type: ignore[arg-type]
    client = _build_test_client(service)

    for path in [
        "/internal/tracks/dQw4w9WgXcQ/lyrics",
        "/internal/search/suggestions?q=daft",
        "/internal/artists/UC123",
        "/internal/albums/MPREb_123",
        "/internal/explore/charts?country=PL",
        "/internal/explore/moods",
        "/internal/explore/moods/ggMPOg1uX1JOQWZFeDByc2Jm",
        "/internal/explore/popular-playlists?country=PL",
        "/internal/explore/playlists/PL_TEST_1",
    ]:
        resp = client.get(path)
        assert resp.status_code == 401, f"Expected 401 for {path}"


@pytest.mark.asyncio
async def test_lyrics_synced_cached_for_7_days() -> None:
    settings = Settings()
    redis = InMemoryRedisCache()
    yt = AsyncMock()
    yt.fetch_lyrics_raw.return_value = {
        "hasTimestamps": True,
        "source": "Source: Musixmatch",
        "lyrics": [
            {"start_time": 1200, "end_time": 4500, "text": "Around the world"},
            {"start_time": 4600, "end_time": 8000, "text": "Around the world"},
        ],
    }

    service = MetadataService(settings, redis, yt)  # type: ignore[arg-type]
    first = await service.get_lyrics("vid123")
    second = await service.get_lyrics("vid123")

    assert first.found is True
    assert first.hasTimestamps is True
    assert len(first.syncedLyrics) == 2
    assert first.syncedLyrics[0].startTimeMs == 1200
    assert first.plainLyrics == "Around the world\nAround the world"
    assert first.source == "Source: Musixmatch"
    assert second == first
    assert yt.fetch_lyrics_raw.await_count == 1
    assert redis.ttls["sonus:meta:lyrics:vid123"] == 7 * 24 * 3600


@pytest.mark.asyncio
async def test_lyrics_not_found_is_negative_cached_for_24h() -> None:
    settings = Settings()
    redis = InMemoryRedisCache()
    yt = AsyncMock()
    yt.fetch_lyrics_raw.return_value = None

    service = MetadataService(settings, redis, yt)  # type: ignore[arg-type]
    first = await service.get_lyrics("instrumental01")
    second = await service.get_lyrics("instrumental01")

    assert first.found is False
    assert first.plainLyrics is None
    assert first.syncedLyrics == []
    assert second.found is False
    # Must NOT query ytmusicapi a second time
    assert yt.fetch_lyrics_raw.await_count == 1
    assert redis.ttls["sonus:meta:lyrics:instrumental01"] == 24 * 3600


@pytest.mark.asyncio
async def test_search_suggestions_cached_for_1h() -> None:
    settings = Settings()
    redis = InMemoryRedisCache()
    yt = AsyncMock()
    yt.get_search_suggestions.return_value = ["daft punk", "daft punk instant crush"]

    service = MetadataService(settings, redis, yt)  # type: ignore[arg-type]
    first = await service.get_search_suggestions("Daft")
    second = await service.get_search_suggestions("  daft ")

    assert first.suggestions == ["daft punk", "daft punk instant crush"]
    assert second.suggestions == first.suggestions
    assert yt.get_search_suggestions.await_count == 1
    assert all(ttl == 3600 for ttl in redis.ttls.values())


@pytest.mark.asyncio
async def test_artist_and_album_cached_for_24h_and_mapped_to_sonus_format() -> None:
    settings = Settings()
    redis = InMemoryRedisCache()
    yt = AsyncMock()
    yt.get_artist_raw.return_value = {
        "name": "Daft Punk",
        "description": "French electronic duo",
        "subscribers": "5M",
        "thumbnails": [{"url": "https://img/banner.jpg", "width": 1200, "height": 500}],
        "songs": {
            "results": [
                {
                    "videoId": "v1",
                    "title": "Get Lucky",
                    "artists": [{"name": "Daft Punk", "id": "UC_DP"}],
                    "album": {"name": "RAM", "id": "MPREb_RAM"},
                    "duration": "4:08",
                    "thumbnails": [{"url": "https://img/t1.jpg", "width": 400, "height": 400}],
                }
            ]
        },
        "albums": {
            "results": [
                {
                    "browseId": "MPREb_RAM",
                    "title": "Random Access Memories",
                    "year": "2013",
                    "thumbnails": [{"url": "https://img/ram.jpg", "width": 544, "height": 544}],
                }
            ]
        },
        "singles": {"results": []},
        "related": {
            "results": [
                {
                    "browseId": "UC_JST",
                    "title": "Justice",
                    "subscribers": "1M",
                    "thumbnails": [{"url": "https://img/jst.jpg", "width": 400, "height": 400}],
                }
            ]
        },
    }
    yt.get_album_raw.return_value = {
        "title": "Random Access Memories",
        "year": "2013",
        "artists": [{"name": "Daft Punk", "id": "UC_DP"}],
        "thumbnails": [{"url": "https://img/ram.jpg", "width": 544, "height": 544}],
        "tracks": [
            {
                "videoId": "v1",
                "title": "Give Life Back to Music",
                "duration_seconds": 275,
            }
        ],
    }

    service = MetadataService(settings, redis, yt)  # type: ignore[arg-type]
    artist = await service.get_artist("UC_DP")
    album = await service.get_album("MPREb_RAM")

    assert artist.name == "Daft Punk"
    assert len(artist.topTracks) == 1
    assert artist.topTracks == artist.topSongs
    assert artist.topTracks[0].externalId == "v1"
    assert artist.topTracks[0].artistBrowseId == "UC_DP"
    assert artist.topTracks[0].albumBrowseId == "MPREb_RAM"
    assert artist.albums[0].browseId == "MPREb_RAM"
    assert artist.relatedArtists[0].name == "Justice"

    assert album.title == "Random Access Memories"
    assert album.artist == "Daft Punk"
    assert album.tracks[0].durationMs == 275_000
    assert album.tracks[0].album == "Random Access Memories"
    assert album.tracks[0].coverUrl == "https://img/ram.jpg"

    assert redis.ttls["sonus:meta:artist:UC_DP"] == 24 * 3600
    assert redis.ttls["sonus:meta:album:MPREb_RAM"] == 24 * 3600


@pytest.mark.asyncio
async def test_charts_and_moods_cached_for_6h() -> None:
    settings = Settings()
    redis = InMemoryRedisCache()
    yt = AsyncMock()
    yt.get_charts_raw.return_value = {
        "songs": {
            "items": [
                {
                    "videoId": "pl_hit_1",
                    "title": "Hit PL",
                    "artists": [{"name": "Taco Hemingway", "id": "UC_TACO"}],
                    "rank": "1",
                    "trend": "up",
                    "duration": "3:15",
                }
            ]
        },
        "artists": {
            "items": [
                {
                    "browseId": "UC_TACO",
                    "title": "Taco Hemingway",
                    "rank": "1",
                    "trend": "neutral",
                    "subscribers": "1.2M",
                }
            ]
        },
    }
    yt.get_mood_categories_raw.return_value = {
        "Moods & moments": [{"title": "Chill", "params": "p_chill"}],
        "Genres": [{"title": "Hip-Hop", "params": "p_hiphop"}],
    }
    yt.get_mood_playlists_raw.return_value = [
        {
            "playlistId": "RDCLAK5uy_chill",
            "title": "Polish Chill",
            "description": "Relaxing tracks",
            "thumbnails": [{"url": "https://img/chill.jpg", "width": 544, "height": 544}],
        }
    ]

    service = MetadataService(settings, redis, yt)  # type: ignore[arg-type]
    charts = await service.get_charts("pl")
    moods = await service.get_mood_categories()
    playlists = await service.get_mood_playlists("p_chill")

    assert charts.country == "PL"
    assert charts.songs[0].rank == "1"
    assert charts.artists[0].browseId == "UC_TACO"
    assert len(moods.sections) == 2
    assert moods.sections[0].items[0].params == "p_chill"
    assert playlists.playlists[0].playlistId == "RDCLAK5uy_chill"

    assert redis.ttls["sonus:meta:charts:PL"] == 6 * 3600
    assert redis.ttls["sonus:meta:mood_categories"] == 6 * 3600
    assert all(ttl == 6 * 3600 for ttl in redis.ttls.values())


@pytest.mark.asyncio
async def test_charts_handles_list_sections_and_upstream_fallback() -> None:
    settings = Settings()
    redis = InMemoryRedisCache()
    yt = AsyncMock()
    # Newer ytmusicapi versions can return list directly instead of {"items": [...]}
    yt.get_charts_raw.return_value = {
        "videos": [
            {
                "videoId": "vid_list_1",
                "title": "List Hit",
                "artists": [{"name": "Sanah", "id": "UC_SANAH"}],
                "rank": "1",
                "duration": "3:20",
            }
        ],
        "artists": [
            {
                "browseId": "UC_SANAH",
                "title": "Sanah",
                "rank": "1",
            }
        ],
    }

    service = MetadataService(settings, redis, yt)  # type: ignore[arg-type]
    charts = await service.get_charts("PL")

    assert charts.country == "PL"
    assert len(charts.songs) == 1
    assert charts.songs[0].externalId == "vid_list_1"
    assert charts.artists[0].browseId == "UC_SANAH"


@pytest.mark.asyncio
async def test_popular_playlists_combines_charts_and_moods_with_6h_cache() -> None:
    settings = Settings()
    redis = InMemoryRedisCache()
    yt = AsyncMock()
    yt.get_charts_raw.return_value = {
        "songs": {
            "playlist": "PL_TOP_PL",
            "items": [
                {
                    "videoId": "v1",
                    "title": "Polski Hit",
                    "thumbnails": [{"url": "https://img/top_pl.jpg", "width": 544, "height": 544}],
                }
            ],
        },
        "videos": {
            "playlist": "PL_VIDEOS_PL",
            "items": [],
        },
    }
    yt.search_playlists_raw.return_value = [
        {
            "browseId": "PL_EXTRA_HIT",
            "title": "Polskie Hity 2026",
            "author": "YouTube Music",
            "itemCount": "50",
            "thumbnails": [{"url": "https://img/extra.jpg", "width": 544, "height": 544}],
        }
    ]
    yt.get_mood_categories_raw.return_value = {
        "Moods & moments": [{"title": "Chill", "params": "p_chill"}],
        "Genres": [{"title": "Pop", "params": "p_pop"}],
    }
    yt.get_mood_playlists_raw.side_effect = [
        [
            {
                "playlistId": "RDCLAK5uy_chill",
                "title": "Chillout Polska",
                "description": "Relaks",
                "thumbnails": [{"url": "https://img/chill.jpg", "width": 544, "height": 544}],
            }
        ],
        [
            {
                "playlistId": "RDCLAK5uy_pop",
                "title": "Pop Hits",
                "description": "Pop",
                "thumbnails": [{"url": "https://img/pop.jpg", "width": 544, "height": 544}],
            },
            {
                # Duplicate across sections must be deduplicated
                "playlistId": "PL_TOP_PL",
                "title": "Duplicate Top",
            },
        ],
    ]

    service = MetadataService(settings, redis, yt)  # type: ignore[arg-type]
    first = await service.get_popular_playlists("pl")
    second = await service.get_popular_playlists("PL")

    assert first.country == "PL"
    section_ids = [s.id for s in first.sections]
    assert section_ids == ["top-charts", "popular-moods", "popular-genres"]
    assert first.sections[0].title == "Top w Polsce"
    all_ids = [pl.playlistId for s in first.sections for pl in s.playlists]
    assert "PL_TOP_PL" in all_ids
    assert "RDCLAK5uy_chill" in all_ids
    assert "RDCLAK5uy_pop" in all_ids
    # No duplicates across sections
    assert len(all_ids) == len(set(all_ids))
    # Served from cache on second call
    assert second == first
    assert redis.ttls["sonus:meta:popular_playlists:PL"] == 6 * 3600


@pytest.mark.asyncio
async def test_explore_playlist_detail_maps_unified_tracks_and_caches_6h() -> None:
    settings = Settings()
    redis = InMemoryRedisCache()
    yt = AsyncMock()
    yt.get_playlist_raw.return_value = {
        "title": "Top 100 Polska",
        "description": "Najpopularniejsze utwory",
        "author": {"name": "YouTube Music"},
        "trackCount": 1,
        "tracks": [
            {
                "videoId": "vid_99",
                "title": "Szampan",
                "artists": [{"name": "sanah", "id": "UC_SANAH"}],
                "album": {"name": "Królowa dram", "id": "MPREb_KD"},
                "duration": "3:22",
                "thumbnails": [{"url": "https://img/sanah.jpg", "width": 544, "height": 544}],
            }
        ],
    }

    service = MetadataService(settings, redis, yt)  # type: ignore[arg-type]
    detail = await service.get_explore_playlist("PL_TOP_PL", limit=50)

    assert detail.playlistId == "PL_TOP_PL"
    assert detail.title == "Top 100 Polska"
    assert detail.trackCount == 1
    assert detail.coverUrl == "https://img/sanah.jpg"
    assert len(detail.tracks) == 1
    assert detail.tracks[0].sourceProvider.value == "YOUTUBE"
    assert detail.tracks[0].artistBrowseId == "UC_SANAH"
    assert detail.tracks[0].albumBrowseId == "MPREb_KD"
    assert detail.tracks[0].durationMs == 202_000
    assert redis.ttls["sonus:meta:explore_playlist:PL_TOP_PL:50"] == 6 * 3600


def test_ytdlp_anti_bot_options_configure_cookies_proxy_and_pot_provider(tmp_path) -> None:
    from app.adapters.youtube import YouTubeAdapter

    cookies_src = tmp_path / "cookies.txt"
    cookies_src.write_text("# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tTEST\t1\n", encoding="utf-8")
    cache_dir = tmp_path / "cache"

    settings = Settings(
        audio_cache_dir=str(cache_dir),
        ytdlp_cookies_file=str(cookies_src),
        ytdlp_proxy_url="socks5://127.0.0.1:1080",
        ytdlp_pot_provider_url="http://bgutil-pot-provider:4416/",
    )
    adapter = YouTubeAdapter(settings=settings)
    opts = adapter._build_ytdlp_opts({"quiet": True})

    assert opts["proxy"] == "socks5://127.0.0.1:1080"
    assert opts["extractor_args"]["youtubepot-bgutilhttp"]["base_url"] == [
        "http://bgutil-pot-provider:4416"
    ]
    # Cookies must be copied into writable cache dir (safe with read-only mount)
    assert opts["cookiefile"] == str(cache_dir / "ytdlp-cookies.txt")
    assert (cache_dir / "ytdlp-cookies.txt").exists()



