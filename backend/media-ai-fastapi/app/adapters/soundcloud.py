from __future__ import annotations

import asyncio
from typing import Any

import yt_dlp

from app.adapters.base import (
    MediaProviderAdapter,
    guess_audio_mime_type,
    parse_duration_ms,
    select_direct_audio_format,
)
from app.models.schemas import ResolvedStreamInfo, SearchTrackResult, SourceProvider


class SoundCloudAdapter(MediaProviderAdapter):
    @property
    def provider(self) -> SourceProvider:
        return SourceProvider.SOUNDCLOUD

    async def search(self, query: str, limit: int) -> list[SearchTrackResult]:
        return await asyncio.to_thread(self._search_sync, query, limit)

    async def resolve_stream(
        self, external_id: str, source_url: str | None = None
    ) -> ResolvedStreamInfo:
        if source_url:
            target_url = source_url
        elif external_id.startswith("http://") or external_id.startswith("https://"):
            target_url = external_id
        else:
            target_url = f"https://api.soundcloud.com/tracks/{external_id}"
        return await asyncio.to_thread(self._extract_stream, target_url)

    def _search_sync(self, query: str, limit: int) -> list[SearchTrackResult]:
        ydl_opts: dict[str, Any] = {
            "quiet": True,
            "no_warnings": True,
            "extract_flat": "in_playlist",
            "skip_download": True,
            "ignoreerrors": True,
        }
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(f"scsearch{limit}:{query}", download=False)

        entries = (info or {}).get("entries") or []
        results: list[SearchTrackResult] = []
        seen_ids: set[str] = set()

        for entry in entries:
            if not entry:
                continue
            source_url = entry.get("webpage_url") or entry.get("url")
            external_id = str(entry.get("id") or source_url or "").strip()
            title = entry.get("title")
            if not external_id or not title or external_id in seen_ids:
                continue
            seen_ids.add(external_id)

            artist = entry.get("uploader") or entry.get("artist") or "Unknown Artist"
            cover_url = entry.get("thumbnail")
            if not cover_url and entry.get("thumbnails"):
                valid = [t for t in entry["thumbnails"] if t.get("url")]
                if valid:
                    cover_url = str(valid[-1]["url"])

            results.append(
                SearchTrackResult(
                    sourceProvider=SourceProvider.SOUNDCLOUD,
                    externalId=external_id,
                    title=str(title).strip(),
                    artist=str(artist).strip(),
                    album=None,
                    durationMs=parse_duration_ms(entry.get("duration")),
                    coverUrl=str(cover_url) if cover_url else None,
                    sourceUrl=str(source_url) if source_url else None,
                )
            )
            if len(results) >= limit:
                break

        return results

    def _extract_stream(self, target_url: str) -> ResolvedStreamInfo:
        ydl_opts: dict[str, Any] = {
            "format": "http_mp3_1_0/bestaudio[protocol^=http]/bestaudio/best",
            "noplaylist": True,
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
        }
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(target_url, download=False)

        if not info:
            raise RuntimeError(f"yt-dlp returned empty metadata for SoundCloud URL: {target_url}")

        stream_url, ext, content_length, headers = select_direct_audio_format(info)
        return ResolvedStreamInfo(
            streamUrl=stream_url,
            mimeType=guess_audio_mime_type(ext),
            extension=ext,
            contentLength=content_length,
            httpHeaders=headers,
        )
