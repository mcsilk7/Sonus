from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any

from app.models.schemas import ResolvedStreamInfo, SearchTrackResult, SourceProvider
from app.services.audio_validator import (
    is_hls_protocol,
    is_hls_url,
    normalize_audio_mime_type,
)

_AUDIO_MIME_TYPES: dict[str, str] = {
    "webm": "audio/webm",
    "m4a": "audio/mp4",
    "mp4": "audio/mp4",
    "mp3": "audio/mpeg",
    "opus": "audio/ogg",
    "ogg": "audio/ogg",
    "oga": "audio/ogg",
    "flac": "audio/flac",
    "wav": "audio/wav",
    "aac": "audio/aac",
}

_PROGRESSIVE_PROTOCOLS = frozenset({"http", "https"})


@dataclass(slots=True)
class SelectedAudioFormat:
    url: str
    ext: str
    content_length: int | None
    headers: dict[str, str]
    protocol: str | None
    is_hls: bool


def guess_audio_mime_type(ext: str | None) -> str:
    if not ext:
        return "audio/mpeg"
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


def _is_progressive_audio_format(fmt: dict[str, Any]) -> bool:
    url = str(fmt.get("url") or "")
    protocol = str(fmt.get("protocol") or "").strip().lower()
    if not url or protocol not in _PROGRESSIVE_PROTOCOLS:
        return False
    if is_hls_protocol(protocol) or is_hls_url(url):
        return False
    if fmt.get("acodec") in (None, "none"):
        return False
    if fmt.get("vcodec") not in (None, "none"):
        return False
    return True


def select_audio_format(info: dict[str, Any]) -> SelectedAudioFormat:
    """
    Picks the best playable audio format from yt-dlp extracted metadata.
    1. Always prioritizes progressive HTTP(S) audio-only streams (compatible with Range requests
       and native Chromium <audio> demuxers).
    2. If a track only exposes HLS (m3u8 / m3u8_native) streams, selects the best audio HLS
       format and explicitly flags `is_hls=True` so callers transcode via ffmpeg instead of
       sending raw `.m3u8` manifests to the client or R2/MinIO cache.
    """
    formats = [f for f in (info.get("formats") or []) if isinstance(f, dict)]

    # 1. Strictly prefer progressive HTTP(S) non-HLS audio-only streams
    direct_audio = [f for f in formats if _is_progressive_audio_format(f)]
    if direct_audio:
        direct_audio.sort(
            key=lambda f: (
                1 if str(f.get("ext") or "").lower() in ("mp3", "m4a", "webm", "ogg", "opus") else 0,
                float(f.get("abr") or f.get("tbr") or 0),
            ),
            reverse=True,
        )
        chosen = direct_audio[0]
        ext = str(chosen.get("ext") or info.get("ext") or "mp3")
        content_length = chosen.get("filesize") or chosen.get("filesize_approx")
        headers = dict(chosen.get("http_headers") or info.get("http_headers") or {})
        protocol = str(chosen.get("protocol") or "https")
        return SelectedAudioFormat(
            url=str(chosen["url"]),
            ext=ext,
            content_length=int(content_length) if content_length else None,
            headers=headers,
            protocol=protocol,
            is_hls=False,
        )

    # 2. Check yt-dlp's top-level selected format / requested_formats
    url = info.get("url")
    chosen_fmt: dict[str, Any] = info
    if not url and info.get("requested_formats"):
        for req_fmt in info["requested_formats"]:
            if req_fmt.get("url") and req_fmt.get("acodec") not in (None, "none"):
                url = req_fmt["url"]
                chosen_fmt = req_fmt
                break

    # 3. Fallback: scan remaining audio formats (e.g. HLS-only tracks on SoundCloud)
    if not url and formats:
        audio_candidates = [
            f
            for f in formats
            if f.get("url") and f.get("acodec") not in (None, "none")
        ]
        if audio_candidates:
            audio_candidates.sort(
                key=lambda f: (
                    0 if is_hls_protocol(f.get("protocol")) or is_hls_url(f.get("url")) else 1,
                    float(f.get("abr") or f.get("tbr") or 0),
                ),
                reverse=True,
            )
            chosen_fmt = audio_candidates[0]
            url = chosen_fmt["url"]

    if not url:
        raise RuntimeError("yt-dlp did not return a playable audio stream URL")

    url_str = str(url)
    ext = str(chosen_fmt.get("ext") or info.get("ext") or "mp3")
    content_length = chosen_fmt.get("filesize") or chosen_fmt.get("filesize_approx") or info.get("filesize")
    headers = dict(chosen_fmt.get("http_headers") or info.get("http_headers") or {})
    protocol = str(chosen_fmt.get("protocol") or info.get("protocol") or "") or None
    hls = is_hls_protocol(protocol) or is_hls_url(url_str)

    return SelectedAudioFormat(
        url=url_str,
        ext=ext,
        content_length=None if hls else (int(content_length) if content_length else None),
        headers=headers,
        protocol=protocol,
        is_hls=hls,
    )


def select_direct_audio_format(info: dict[str, Any]) -> tuple[str, str, int | None, dict[str, str]]:
    """Backward-compatible wrapper returning `(url, ext, content_length, headers)`."""
    selected = select_audio_format(info)
    return selected.url, selected.ext, selected.content_length, selected.headers


def build_resolved_stream_info(selected: SelectedAudioFormat) -> ResolvedStreamInfo:
    if selected.is_hls:
        # HLS-only tracks are always transcoded on-the-fly by ffmpeg to MP3 192k
        return ResolvedStreamInfo(
            streamUrl=selected.url,
            mimeType="audio/mpeg",
            extension="mp3",
            contentLength=None,
            httpHeaders=selected.headers,
            protocol=selected.protocol or "m3u8_native",
            isHls=True,
        )

    mime = normalize_audio_mime_type(guess_audio_mime_type(selected.ext), selected.ext)
    return ResolvedStreamInfo(
        streamUrl=selected.url,
        mimeType=mime,
        extension=selected.ext,
        contentLength=selected.content_length,
        httpHeaders=selected.headers,
        protocol=selected.protocol,
        isHls=False,
    )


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
