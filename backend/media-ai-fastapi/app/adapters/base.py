from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from app.models.schemas import ResolvedStreamInfo, SearchTrackResult, SourceProvider

_AUDIO_MIME_TYPES: dict[str, str] = {
    "webm": "audio/webm",
    "m4a": "audio/mp4",
    "mp4": "audio/mp4",
    "mp3": "audio/mpeg",
    "opus": "audio/opus",
    "ogg": "audio/ogg",
    "oga": "audio/ogg",
    "flac": "audio/flac",
    "wav": "audio/wav",
    "aac": "audio/aac",
}


def guess_audio_mime_type(ext: str | None) -> str:
    if not ext:
        return "application/octet-stream"
    return _AUDIO_MIME_TYPES.get(ext.lower().lstrip("."), "audio/mpeg")


def parse_duration_ms(value: Any) -> int:
    if value is None:
        return 0
    if isinstance(value, (int, float)):
        return max(0, int(round(value * 1000)))
    if isinstance(value, str):
        parts = value.strip().split(":")
        try:
            seconds = 0
            for part in parts:
                seconds = seconds * 60 + int(part)
            return max(0, seconds * 1000)
        except ValueError:
            return 0
    return 0


def select_direct_audio_format(info: dict[str, Any]) -> tuple[str, str, int | None, dict[str, str]]:
    """
    Pick the best direct HTTP(S) audio stream from yt-dlp extracted metadata.
    Prefers progressive HTTP(S) audio-only streams (compatible with Range requests).
    """
    formats = info.get("formats") or []
    direct_audio = [
        f
        for f in formats
        if f.get("url")
        and f.get("protocol") in ("http", "https")
        and f.get("acodec") not in (None, "none")
        and f.get("vcodec") in (None, "none")
    ]
    if direct_audio:
        direct_audio.sort(
            key=lambda f: (
                1 if f.get("ext") in ("webm", "m4a", "mp3", "opus") else 0,
                float(f.get("abr") or f.get("tbr") or 0),
            ),
            reverse=True,
        )
        chosen = direct_audio[0]
        ext = str(chosen.get("ext") or info.get("ext") or "webm")
        content_length = chosen.get("filesize") or chosen.get("filesize_approx")
        headers = dict(chosen.get("http_headers") or info.get("http_headers") or {})
        return str(chosen["url"]), ext, int(content_length) if content_length else None, headers

    url = info.get("url")
    if not url and info.get("requested_formats"):
        for req_fmt in info["requested_formats"]:
            if req_fmt.get("url") and req_fmt.get("acodec") not in (None, "none"):
                url = req_fmt["url"]
                ext = str(req_fmt.get("ext") or info.get("ext") or "webm")
                content_length = req_fmt.get("filesize") or req_fmt.get("filesize_approx")
                headers = dict(req_fmt.get("http_headers") or info.get("http_headers") or {})
                return str(url), ext, int(content_length) if content_length else None, headers

    if not url:
        raise RuntimeError("yt-dlp did not return a playable audio stream URL")

    ext = str(info.get("ext") or "webm")
    content_length = info.get("filesize") or info.get("filesize_approx")
    headers = dict(info.get("http_headers") or {})
    return str(url), ext, int(content_length) if content_length else None, headers


class MediaProviderAdapter(ABC):
    @property
    @abstractmethod
    def provider(self) -> SourceProvider:
        raise NotImplementedError

    @abstractmethod
    async def search(self, query: str, limit: int) -> list[SearchTrackResult]:
        raise NotImplementedError

    @abstractmethod
    async def resolve_stream(
        self, external_id: str, source_url: str | None = None
    ) -> ResolvedStreamInfo:
        raise NotImplementedError
