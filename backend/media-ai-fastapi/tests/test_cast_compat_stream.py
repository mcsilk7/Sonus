from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.internal import router as internal_router
from app.core.config import Settings, get_settings
from app.core.db import TrackRecord
from app.models.schemas import SourceProvider


class _StubMediaService:
    def __init__(self, track: TrackRecord, mp3_file: Path) -> None:
        self._track = track
        self._mp3_file = mp3_file

    async def get_track(self, track_id):  # noqa: ANN001
        return self._track

    async def ensure_cast_mp3_file(self, track: TrackRecord) -> Path:
        return self._mp3_file


def test_cast_compat_mp3_stream_supports_http_range(tmp_path: Path) -> None:
    mp3_file = tmp_path / "sample.mp3"
    payload = b"ID3" + bytes(range(256)) * 4  # 1027 bytes
    mp3_file.write_bytes(payload)

    track = TrackRecord(
        id=uuid4(),
        source_provider=SourceProvider.YOUTUBE,
        external_id="dQw4w9WgXcQ",
        title="Test Song",
        artist="Test Artist",
        album=None,
        duration_ms=180000,
        cover_url=None,
        source_url=None,
        storage_key=None,
        mime_type="audio/webm",
        file_size_bytes=None,
        is_cached=False,
    )

    app = FastAPI()
    test_settings = Settings(internal_api_key="test-key")
    app.dependency_overrides[get_settings] = lambda: test_settings
    app.state.settings = test_settings
    app.state.media_service = _StubMediaService(track, mp3_file)
    app.state.http_client = None
    app.include_router(internal_router)

    client = TestClient(app)

    # Full request (200 OK)
    res_full = client.get(
        f"/internal/v1/media/{track.id}/stream?compat=mp3",
        headers={"X-Internal-Api-Key": "test-key"},
    )
    assert res_full.status_code == 200
    assert res_full.headers["content-type"].startswith("audio/mpeg")
    assert res_full.headers["accept-ranges"] == "bytes"
    assert int(res_full.headers["content-length"]) == len(payload)
    assert res_full.content == payload

    # Partial Range request (206 Partial Content) for TV seeking
    res_range = client.get(
        f"/internal/v1/media/{track.id}/stream?compat=mp3",
        headers={"X-Internal-Api-Key": "test-key", "Range": "bytes=10-109"},
    )
    assert res_range.status_code == 206
    assert res_range.headers["content-range"] == f"bytes 10-109/{len(payload)}"
    assert int(res_range.headers["content-length"]) == 100
    assert res_range.content == payload[10:110]
