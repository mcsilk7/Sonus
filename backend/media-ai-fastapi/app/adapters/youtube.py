from __future__ import annotations

import asyncio
import logging
from typing import Any

import yt_dlp
from ytmusicapi import YTMusic

from app.adapters.base import (
    MediaProviderAdapter,
    guess_audio_mime_type,
    parse_duration_ms,
    select_direct_audio_format,
)
from app.models.schemas import ResolvedStreamInfo, SearchTrackResult, SourceProvider

logger = logging.getLogger(__name__)


class YouTubeAdapter(MediaProviderAdapter):
    def __init__(self) -> None:
        self._ytmusic = YTMusic()

    @property
    def provider(self) -> SourceProvider:
        return SourceProvider.YOUTUBE

    async def search(self, query: str, limit: int) -> list[SearchTrackResult]:
        try:
            results = await asyncio.to_thread(self._search_ytmusic, query, limit)
            if results:
                return results
        except Exception as exc:
            logger.warning("ytmusicapi search failed for '%s', falling back to yt-dlp: %s", query, exc)

        return await asyncio.to_thread(self._search_ytdlp_fallback, query, limit)

    async def resolve_stream(
        self, external_id: str, source_url: str | None = None
    ) -> ResolvedStreamInfo:
        target_url = source_url or f"https://www.youtube.com/watch?v={external_id}"
        return await asyncio.to_thread(self._extract_stream, target_url)

    def _search_ytmusic(self, query: str, limit: int) -> list[SearchTrackResult]:
        raw_items = self._ytmusic.search(query, filter="songs", limit=limit)
        results: list[SearchTrackResult] = []
        seen_ids: set[str] = set()

        for item in raw_items or []:
            video_id = item.get("videoId")
            title = item.get("title")
            if not video_id or not title or video_id in seen_ids:
                continue
            seen_ids.add(video_id)

            artists = item.get("artists") or []
            artist_names = [a.get("name", "").strip() for a in artists if a.get("name")]
            artist = ", ".join(artist_names) if artist_names else "Unknown Artist"

            album_obj = item.get("album")
            album = album_obj.get("name") if isinstance(album_obj, dict) else None

            duration_ms = parse_duration_ms(
                item.get("duration_seconds")
                if item.get("duration_seconds") is not None
                else item.get("duration")
            )

            cover_url = self._pick_best_thumbnail(item.get("thumbnails"))
            results.append(
                SearchTrackResult(
                    sourceProvider=SourceProvider.YOUTUBE,
                    externalId=str(video_id),
                    title=str(title).strip(),
                    artist=artist,
                    album=str(album).strip() if album else None,
                    durationMs=duration_ms,
                    coverUrl=cover_url,
                    sourceUrl=f"https://www.youtube.com/watch?v={video_id}",
                )
            )
            if len(results) >= limit:
                break

        return results

    def _search_ytdlp_fallback(self, query: str, limit: int) -> list[SearchTrackResult]:
        ydl_opts: dict[str, Any] = {
            "quiet": True,
            "no_warnings": True,
            "extract_flat": "in_playlist",
            "skip_download": True,
            "default_search": f"ytsearch{limit}",
        }
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(f"ytsearch{limit}:{query}", download=False)

        entries = (info or {}).get("entries") or []
        results: list[SearchTrackResult] = []
        for entry in entries:
            if not entry:
                continue
            video_id = entry.get("id")
            title = entry.get("title")
            if not video_id or not title:
                continue

            artist = entry.get("uploader") or entry.get("channel") or "Unknown Artist"
            cover_url = entry.get("thumbnail") or self._pick_best_thumbnail(entry.get("thumbnails"))
            results.append(
                SearchTrackResult(
                    sourceProvider=SourceProvider.YOUTUBE,
                    externalId=str(video_id),
                    title=str(title).strip(),
                    artist=str(artist).strip(),
                    album=None,
                    durationMs=parse_duration_ms(entry.get("duration")),
                    coverUrl=cover_url,
                    sourceUrl=f"https://www.youtube.com/watch?v={video_id}",
                )
            )
            if len(results) >= limit:
                break

        return results

    def _extract_stream(self, target_url: str) -> ResolvedStreamInfo:
        ydl_opts: dict[str, Any] = {
            "format": "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio/best",
            "noplaylist": True,
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
        }
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(target_url, download=False)

        if not info:
            raise RuntimeError(f"yt-dlp returned empty metadata for {target_url}")

        stream_url, ext, content_length, headers = select_direct_audio_format(info)
        return ResolvedStreamInfo(
            streamUrl=stream_url,
            mimeType=guess_audio_mime_type(ext),
            extension=ext,
            contentLength=content_length,
            httpHeaders=headers,
        )

    @staticmethod
    def _pick_best_thumbnail(thumbnails: list[dict[str, Any]] | None) -> str | None:
        if not thumbnails:
            return None
        valid = [t for t in thumbnails if t.get("url")]
        if not valid:
            return None
        valid.sort(key=lambda t: int(t.get("width") or 0) * int(t.get("height") or 0), reverse=True)
        return str(valid[0]["url"])
