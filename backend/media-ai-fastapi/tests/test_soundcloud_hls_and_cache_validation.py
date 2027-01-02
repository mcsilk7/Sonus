from __future__ import annotations

import asyncio
import subprocess
from pathlib import Path
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.adapters.base import (
    MediaProviderAdapter,
    build_resolved_stream_info,
    select_audio_format,
)
from app.adapters.soundcloud import SOUNDCLOUD_FORMAT_SELECTOR
from app.api.internal import router as internal_router
from app.cli.clean_poisoned_cache import clean_poisoned_cache
from app.core.config import Settings, get_settings
from app.core.db import TrackRecord
from app.models.schemas import ResolvedStreamInfo, SearchTrackResult, SourceProvider
from app.services.audio_validator import (
    MIN_VALID_AUDIO_BYTES,
    detect_poisoned_bytes,
    normalize_audio_mime_type,
    validate_audio_file,
)
from app.services.media_service import MediaService


def _generate_valid_mp3(dest: Path, duration_sec: int = 2) -> Path:
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=440:duration={duration_sec}",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            "-ar",
            "44100",
            "-ac",
            "2",
            str(dest),
        ],
        check=True,
    )
    return dest


def _generate_local_hls_playlist(dest_dir: Path, duration_sec: int = 2) -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    playlist_path = dest_dir / "index.m3u8"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=523:duration={duration_sec}",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-f",
            "hls",
            "-hls_time",
            "1",
            "-hls_playlist_type",
            "vod",
            "-hls_segment_filename",
            str(dest_dir / "seg_%03d.ts"),
            str(playlist_path),
        ],
        check=True,
    )
    return playlist_path


class _StaticAdapter(MediaProviderAdapter):
    def __init__(self, resolved: ResolvedStreamInfo) -> None:
        self._resolved = resolved

    @property
    def provider(self) -> SourceProvider:
        return SourceProvider.SOUNDCLOUD

    async def search(self, query: str, limit: int) -> list[SearchTrackResult]:
        return []

    async def resolve_stream(
        self, external_id: str, source_url: str | None = None
    ) -> ResolvedStreamInfo:
        return self._resolved


def _build_app(media_service: MediaService, http_client: httpx.AsyncClient) -> FastAPI:
    app = FastAPI()
    test_settings = Settings(internal_api_key="test-key")
    app.dependency_overrides[get_settings] = lambda: test_settings
    app.state.settings = test_settings
    app.state.media_service = media_service
    app.state.http_client = http_client
    app.include_router(internal_router)
    return app


def test_soundcloud_selector_prefers_progressive_over_hls() -> None:
    assert "protocol!=m3u8" in SOUNDCLOUD_FORMAT_SELECTOR
    assert "protocol!=m3u8_native" in SOUNDCLOUD_FORMAT_SELECTOR

    info = {
        "ext": "mp3",
        "formats": [
            {
                "format_id": "hls_mp3_1_0",
                "url": "https://cf-hls-media.sndcdn.com/playlist/track.m3u8",
                "protocol": "m3u8_native",
                "ext": "mp3",
                "acodec": "mp3",
                "vcodec": "none",
                "abr": 256,
            },
            {
                "format_id": "http_mp3_1_0",
                "url": "https://cf-media.sndcdn.com/progressive.mp3",
                "protocol": "https",
                "ext": "mp3",
                "acodec": "mp3",
                "vcodec": "none",
                "abr": 128,
                "filesize": 3_200_000,
            },
        ],
    }

    selected = select_audio_format(info)
    resolved = build_resolved_stream_info(selected)
    assert selected.is_hls is False
    assert resolved.isHls is False
    assert resolved.streamUrl == "https://cf-media.sndcdn.com/progressive.mp3"
    assert resolved.mimeType == "audio/mpeg"
    assert resolved.protocol == "https"


def test_soundcloud_hls_only_track_is_flagged_as_hls() -> None:
    info = {
        "ext": "opus",
        "url": "https://cf-hls-opus-media.sndcdn.com/playlist/abc.m3u8?Policy=xyz",
        "protocol": "m3u8_native",
        "formats": [
            {
                "format_id": "hls_opus_64",
                "url": "https://cf-hls-opus-media.sndcdn.com/playlist/abc.m3u8?Policy=xyz",
                "protocol": "m3u8_native",
                "ext": "opus",
                "acodec": "opus",
                "vcodec": "none",
                "abr": 64,
            }
        ],
    }

    selected = select_audio_format(info)
    resolved = build_resolved_stream_info(selected)
    assert selected.is_hls is True
    assert resolved.isHls is True
    assert resolved.mimeType == "audio/mpeg"
    assert resolved.extension == "mp3"
    assert resolved.contentLength is None


def test_normalize_audio_mime_never_returns_octet_stream_or_mpegurl() -> None:
    assert normalize_audio_mime_type("application/octet-stream", "mp3") == "audio/mpeg"
    assert normalize_audio_mime_type("application/octet-stream", "webm") == "audio/webm"
    assert normalize_audio_mime_type("application/vnd.apple.mpegurl", "mp3") == "audio/mpeg"
    assert normalize_audio_mime_type("text/html; charset=utf-8", "m4a") == "audio/mp4"
    assert normalize_audio_mime_type("audio/x-m4a") == "audio/mp4"
    assert normalize_audio_mime_type(None, None) == "audio/mpeg"


def test_validate_audio_file_rejects_poisoned_and_accepts_real_mp3(tmp_path: Path) -> None:
    # 1. Too small (< 16 KB)
    tiny = tmp_path / "tiny.mp3"
    tiny.write_bytes(b"ID3" + b"\x00" * 1000)
    res_tiny = asyncio.run(validate_audio_file(tiny, run_ffprobe=False))
    assert res_tiny.valid is False
    assert "file_too_small" in (res_tiny.reason or "")

    # 2. Large #EXTM3U HLS manifest (> 16 KB)
    m3u8 = tmp_path / "poison.mp3"
    m3u8.write_bytes(b"#EXTM3U\n#EXT-X-VERSION:3\n" + (b"#EXTINF:10.0,\nseg.ts\n" * 1000))
    assert m3u8.stat().st_size > MIN_VALID_AUDIO_BYTES
    res_m3u8 = asyncio.run(validate_audio_file(m3u8, run_ffprobe=True))
    assert res_m3u8.valid is False
    assert res_m3u8.reason == "hls_m3u8_playlist"

    # 3. HTML error page (> 16 KB)
    html = tmp_path / "error.mp3"
    html.write_bytes(b"<!DOCTYPE html><html><body>502 Bad Gateway</body></html>" + b" " * 20_000)
    res_html = asyncio.run(validate_audio_file(html, run_ffprobe=True))
    assert res_html.valid is False
    assert res_html.reason == "html_or_xml_document"

    # 4. JSON error body (> 16 KB)
    js = tmp_path / "err.json"
    js.write_bytes(b'{"error": "forbidden", "pad": "' + b"a" * 20_000 + b'"}')
    assert detect_poisoned_bytes(js.read_bytes()[:256]) == "json_error_payload"
    res_json = asyncio.run(validate_audio_file(js, run_ffprobe=False))
    assert res_json.valid is False
    assert res_json.reason == "json_error_payload"

    # 5. Real ffmpeg-generated MP3 (> 16 KB) passes both magic bytes & ffprobe
    real_mp3 = _generate_valid_mp3(tmp_path / "valid.mp3", duration_sec=2)
    assert real_mp3.stat().st_size >= MIN_VALID_AUDIO_BYTES
    res_ok = asyncio.run(validate_audio_file(real_mp3, expected_mime="application/octet-stream", run_ffprobe=True))
    assert res_ok.valid is True
    assert res_ok.mime_type == "audio/mpeg"
    assert res_ok.extension == "mp3"
    assert res_ok.duration_seconds is not None and res_ok.duration_seconds > 1.5


def test_hls_only_track_streams_transcoded_mp3_and_caches_valid_audio(tmp_path: Path) -> None:
    playlist_path = _generate_local_hls_playlist(tmp_path / "hls", duration_sec=2)
    track_id = uuid4()
    track = TrackRecord(
        id=track_id,
        source_provider=SourceProvider.SOUNDCLOUD,
        external_id="sc-hls-1",
        title="HLS Only Song",
        artist="SoundCloud Artist",
        album=None,
        duration_ms=2000,
        cover_url=None,
        source_url="https://soundcloud.com/artist/hls-only-song",
        storage_key=None,
        mime_type=None,
        file_size_bytes=None,
        is_cached=False,
    )

    resolved = ResolvedStreamInfo(
        streamUrl=str(playlist_path),
        mimeType="audio/mpeg",
        extension="mp3",
        contentLength=None,
        httpHeaders={},
        protocol="m3u8_native",
        isHls=True,
    )

    db_mock = AsyncMock()
    db_mock.get_track_by_id.return_value = track
    redis_mock = AsyncMock()
    redis_mock.get_resolved_stream.return_value = None
    redis_mock.acquire_cache_lock.return_value = True
    storage_mock = AsyncMock()

    settings = Settings(internal_api_key="test-key", audio_cache_dir=str(tmp_path / "cache"))
    http_client = httpx.AsyncClient()
    service = MediaService(
        settings=settings,
        db=db_mock,
        redis_cache=redis_mock,
        storage=storage_mock,
        adapters={SourceProvider.SOUNDCLOUD: _StaticAdapter(resolved)},
        http_client=http_client,
    )

    client = TestClient(_build_app(service, http_client))
    resp = client.get(
        f"/internal/v1/media/{track_id}/stream",
        headers={"X-Internal-Api-Key": "test-key"},
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("audio/mpeg")
    assert not resp.content.startswith(b"#EXTM3U")
    assert len(resp.content) >= MIN_VALID_AUDIO_BYTES

    out_mp3 = tmp_path / "streamed_out.mp3"
    out_mp3.write_bytes(resp.content)
    validation = asyncio.run(validate_audio_file(out_mp3, run_ffprobe=True))
    assert validation.valid is True
    assert validation.mime_type == "audio/mpeg"


def test_progressive_proxy_rejects_poisoned_m3u8_and_transcodes_on_the_fly(tmp_path: Path) -> None:
    """
    Even if yt-dlp metadata claims progressive (isHls=False), if the upstream body starts with
    `#EXTM3U` or has HLS Content-Type, `/stream` must intercept it and transcode via ffmpeg.
    """
    playlist_path = _generate_local_hls_playlist(tmp_path / "hls2", duration_sec=2)
    playlist_bytes = playlist_path.read_bytes()
    track_id = uuid4()
    track = TrackRecord(
        id=track_id,
        source_provider=SourceProvider.SOUNDCLOUD,
        external_id="sc-sneaky-hls",
        title="Sneaky HLS",
        artist="Artist",
        album=None,
        duration_ms=2000,
        cover_url=None,
        source_url="https://soundcloud.com/artist/sneaky",
        storage_key=None,
        mime_type=None,
        file_size_bytes=None,
        is_cached=False,
    )

    fake_progressive = ResolvedStreamInfo(
        streamUrl="https://cdn.example.com/audio-stream",
        mimeType="audio/mpeg",
        extension="mp3",
        contentLength=len(playlist_bytes),
        httpHeaders={},
        protocol="https",
        isHls=False,
    )

    def _mock_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={"Content-Type": "application/octet-stream"},
            content=playlist_bytes,
        )

    http_client = httpx.AsyncClient(transport=httpx.MockTransport(_mock_handler))
    db_mock = AsyncMock()
    db_mock.get_track_by_id.return_value = track
    redis_mock = AsyncMock()
    redis_mock.get_resolved_stream.return_value = None
    storage_mock = AsyncMock()

    settings = Settings(internal_api_key="test-key", audio_cache_dir=str(tmp_path / "cache"))
    service = MediaService(
        settings=settings,
        db=db_mock,
        redis_cache=redis_mock,
        storage=storage_mock,
        adapters={SourceProvider.SOUNDCLOUD: _StaticAdapter(fake_progressive)},
        http_client=http_client,
    )

    # Intercept open_live_hls_mp3_stream to read from our local HLS playlist fixture
    real_open = service.open_live_hls_mp3_stream

    async def _redirect_to_local_hls(t: TrackRecord, _r: ResolvedStreamInfo):  # noqa: ANN202
        local_resolved = _r.model_copy(update={"streamUrl": str(playlist_path), "isHls": True})
        return await real_open(t, local_resolved)

    service.open_live_hls_mp3_stream = _redirect_to_local_hls  # type: ignore[method-assign]

    client = TestClient(_build_app(service, http_client))
    resp = client.get(
        f"/internal/v1/media/{track_id}/stream",
        headers={"X-Internal-Api-Key": "test-key"},
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("audio/mpeg")
    assert not resp.content.startswith(b"#EXTM3U")
    assert len(resp.content) >= MIN_VALID_AUDIO_BYTES


def test_background_cache_refuses_poisoned_payload(tmp_path: Path) -> None:
    track_id = uuid4()
    track = TrackRecord(
        id=track_id,
        source_provider=SourceProvider.SOUNDCLOUD,
        external_id="sc-poison",
        title="Broken",
        artist="Artist",
        album=None,
        duration_ms=1000,
        cover_url=None,
        source_url="https://soundcloud.com/artist/broken",
        storage_key=None,
        mime_type=None,
        file_size_bytes=None,
        is_cached=False,
    )
    resolved = ResolvedStreamInfo(
        streamUrl="https://cdn.example.com/broken.mp3",
        mimeType="audio/mpeg",
        extension="mp3",
        contentLength=500,
        httpHeaders={},
        protocol="https",
        isHls=False,
    )

    def _html_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={"Content-Type": "text/html"},
            content=b"<html><body>Error 403</body></html>" + b" " * 20_000,
        )

    http_client = httpx.AsyncClient(transport=httpx.MockTransport(_html_handler))
    db_mock = AsyncMock()
    db_mock.get_track_by_id.return_value = track
    redis_mock = AsyncMock()
    redis_mock.acquire_cache_lock.return_value = True
    storage_mock = AsyncMock()

    settings = Settings(internal_api_key="test-key", audio_cache_dir=str(tmp_path / "cache"))
    service = MediaService(
        settings=settings,
        db=db_mock,
        redis_cache=redis_mock,
        storage=storage_mock,
        adapters={},
        http_client=http_client,
    )

    asyncio.run(service._cache_track_worker(track, resolved))
    storage_mock.upload_file.assert_not_awaited()
    db_mock.mark_track_cached.assert_not_awaited()
    redis_mock.release_cache_lock.assert_awaited_once_with(track_id)


def test_clean_poisoned_cache_evicts_only_bad_soundcloud_objects(tmp_path: Path) -> None:
    good_mp3 = _generate_valid_mp3(tmp_path / "good.mp3", duration_sec=2)
    good_head = good_mp3.read_bytes()[:512]
    good_size = good_mp3.stat().st_size

    t_good = TrackRecord(
        id=uuid4(),
        source_provider="SOUNDCLOUD",
        external_id="1",
        title="Valid Song",
        artist="Artist",
        album=None,
        duration_ms=2000,
        cover_url=None,
        source_url=None,
        storage_key="tracks/good.mp3",
        mime_type="audio/mpeg",
        file_size_bytes=good_size,
        is_cached=True,
    )
    t_m3u8 = TrackRecord(
        id=uuid4(),
        source_provider="SOUNDCLOUD",
        external_id="2",
        title="Poison M3U8",
        artist="Artist",
        album=None,
        duration_ms=2000,
        cover_url=None,
        source_url=None,
        storage_key="tracks/poison_hls.mp3",
        mime_type="audio/mpeg",
        file_size_bytes=25_000,
        is_cached=True,
    )
    t_tiny = TrackRecord(
        id=uuid4(),
        source_provider="SOUNDCLOUD",
        external_id="3",
        title="Truncated",
        artist="Artist",
        album=None,
        duration_ms=2000,
        cover_url=None,
        source_url=None,
        storage_key="tracks/tiny.mp3",
        mime_type="audio/mpeg",
        file_size_bytes=512,
        is_cached=True,
    )

    db_mock = AsyncMock()
    db_mock.list_cached_tracks_by_provider.return_value = [t_good, t_m3u8, t_tiny]
    db_mock.mark_track_evicted.return_value = True

    storage_mock = AsyncMock()

    async def _inspect(key: str, max_bytes: int = 512):  # noqa: ANN202
        if key == "tracks/good.mp3":
            return (good_size, "audio/mpeg", good_head)
        if key == "tracks/poison_hls.mp3":
            return (25_000, "audio/mpeg", b"#EXTM3U\n#EXT-X-VERSION:3\n")
        if key == "tracks/tiny.mp3":
            return (512, "audio/mpeg", b"ID3" + b"\x00" * 509)
        return None

    storage_mock.inspect_object_head.side_effect = _inspect
    redis_mock = AsyncMock()

    report = asyncio.run(
        clean_poisoned_cache(
            db=db_mock,
            storage=storage_mock,
            redis_cache=redis_mock,
            provider="SOUNDCLOUD",
            dry_run=False,
        )
    )

    assert report.scanned == 3
    assert report.valid == 1
    assert report.poisoned == 2
    assert report.cleaned == 2
    assert report.errors == 0
    assert storage_mock.delete_object.await_count == 2
    deleted_keys = [call.args[0] for call in storage_mock.delete_object.await_args_list]
    assert set(deleted_keys) == {"tracks/poison_hls.mp3", "tracks/tiny.mp3"}
    evicted_ids = [call.args[0] for call in db_mock.mark_track_evicted.await_args_list]
    assert set(evicted_ids) == {t_m3u8.id, t_tiny.id}
