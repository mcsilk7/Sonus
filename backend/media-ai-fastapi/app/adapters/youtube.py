from __future__ import annotations

import asyncio
import logging
import shutil
from pathlib import Path
from typing import Any

import yt_dlp
from ytmusicapi import YTMusic

from app.adapters.base import (
    MediaProviderAdapter,
    build_resolved_stream_info,
    parse_duration_ms,
    select_audio_format,
)
from app.core.config import Settings
from app.models.schemas import ResolvedStreamInfo, SearchTrackResult, SourceProvider

logger = logging.getLogger(__name__)


class YouTubeAdapter(MediaProviderAdapter):
    def __init__(self, settings: Settings | None = None) -> None:
        self._ytmusic = YTMusic()
        self._settings = settings

    def _build_ytdlp_opts(self, base_opts: dict[str, Any]) -> dict[str, Any]:
        opts = dict(base_opts)
        if not self._settings:
            return opts

        cookies_path_raw = (self._settings.ytdlp_cookies_file or "").strip()
        if cookies_path_raw:
            src = Path(cookies_path_raw)
            if src.is_file() and src.stat().st_size > 0:
                # Copy read-only mounted cookies.txt to writable cache dir because yt-dlp
                # rewrites the cookie jar on exit and would fail on a :ro bind mount.
                writable_copy = self._settings.cache_path / "ytdlp-cookies.txt"
                try:
                    shutil.copyfile(src, writable_copy)
                    opts["cookiefile"] = str(writable_copy)
                except OSError as exc:
                    logger.warning("Unable to copy cookies file %s: %s", src, exc)
                    opts["cookiefile"] = str(src)
            else:
                logger.warning("Configured YTDLP_COOKIES_FILE does not exist or is empty: %s", src)

        proxy_url = (self._settings.ytdlp_proxy_url or "").strip()
        if proxy_url:
            opts["proxy"] = proxy_url

        pot_url = (self._settings.ytdlp_pot_provider_url or "").strip().rstrip("/")
        if pot_url:
            extractor_args = dict(opts.get("extractor_args") or {})
            extractor_args["youtubepot-bgutilhttp"] = {"base_url": [pot_url]}
            opts["extractor_args"] = extractor_args

        return opts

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

    async def search_ytmusic_songs_only(self, query: str, limit: int = 5) -> list[SearchTrackResult]:
        """
        Queries ytmusicapi with filter='songs' (prefers official ATV audio over OMV videos)
        and propagates network/rate-limit errors so callers can apply retry/backoff.
        """
        return await asyncio.to_thread(self._search_ytmusic, query, limit)

    async def resolve_stream(
        self, external_id: str, source_url: str | None = None
    ) -> ResolvedStreamInfo:
        target_url = source_url or f"https://www.youtube.com/watch?v={external_id}"
        return await asyncio.to_thread(self._extract_stream, target_url)

    async def discover_related(
        self,
        seeds: list[tuple[str, str, str, str]],
        limit: int = 12,
    ) -> list[SearchTrackResult]:
        """
        Discovers related tracks via ytmusicapi from seed tuples:
        (source_provider, external_id, artist, title).
        Uses watch playlists for YOUTUBE seeds and artist/song queries for LOCAL/SOUNDCLOUD.
        """
        if not seeds or limit <= 0:
            return []
        return await asyncio.to_thread(self._discover_related_sync, seeds, limit)

    async def discover_cold_start(self, limit: int = 10) -> list[SearchTrackResult]:
        """
        Fetches trending / chart songs from ytmusicapi for cold-start users.
        """
        if limit <= 0:
            return []
        return await asyncio.to_thread(self._discover_cold_start_sync, limit)

    def _discover_related_sync(
        self,
        seeds: list[tuple[str, str, str, str]],
        limit: int,
    ) -> list[SearchTrackResult]:
        results: list[SearchTrackResult] = []
        seen_ids: set[str] = {ext_id for prov, ext_id, _, _ in seeds if prov == "YOUTUBE"}
        seed_titles = {title.strip().lower() for _, _, _, title in seeds if title}
        per_seed = max(3, (limit // max(1, len(seeds))) + 2)

        for provider, external_id, artist, title in seeds:
            if len(results) >= limit:
                break
            try:
                if provider == "YOUTUBE" and external_id:
                    watch = self._ytmusic.get_watch_playlist(
                        videoId=external_id,
                        limit=per_seed + 3,
                    )
                    raw_tracks = (watch or {}).get("tracks") or []
                    for item in raw_tracks:
                        mapped = self._map_ytmusic_song(item)
                        if not mapped or mapped.externalId in seen_ids:
                            continue
                        seen_ids.add(mapped.externalId)
                        results.append(mapped)
                        if len(results) >= limit:
                            break
                else:
                    query = f"{artist} {title}".strip() if artist else title
                    if not query:
                        continue
                    raw_items = self._ytmusic.search(query, filter="songs", limit=per_seed + 2)
                    for item in raw_items or []:
                        mapped = self._map_ytmusic_song(item)
                        if not mapped or mapped.externalId in seen_ids:
                            continue
                        if mapped.title.strip().lower() in seed_titles:
                            continue
                        seen_ids.add(mapped.externalId)
                        results.append(mapped)
                        if len(results) >= limit:
                            break
            except Exception as exc:
                logger.warning(
                    "ytmusicapi discovery failed for seed (%s:%s): %s",
                    provider,
                    external_id,
                    exc,
                )

        return results[:limit]

    def _discover_cold_start_sync(self, limit: int) -> list[SearchTrackResult]:
        results: list[SearchTrackResult] = []
        seen_ids: set[str] = set()
        try:
            charts = self._ytmusic.get_charts(country="ZZ")
            songs_block = (charts or {}).get("songs") or {}
            items = songs_block.get("items") or []
            for item in items:
                mapped = self._map_ytmusic_song(item)
                if not mapped or mapped.externalId in seen_ids:
                    continue
                seen_ids.add(mapped.externalId)
                results.append(mapped)
                if len(results) >= limit:
                    return results
        except Exception as exc:
            logger.warning("ytmusicapi get_charts failed for cold start, falling back to search: %s", exc)

        try:
            fallback = self._search_ytmusic("top hits popular songs", limit)
            for mapped in fallback:
                if mapped.externalId not in seen_ids:
                    seen_ids.add(mapped.externalId)
                    results.append(mapped)
                if len(results) >= limit:
                    break
        except Exception as exc:
            logger.warning("ytmusicapi cold-start fallback search failed: %s", exc)

        return results[:limit]

    def _map_ytmusic_song(self, item: dict[str, Any]) -> SearchTrackResult | None:
        video_id = item.get("videoId")
        title = item.get("title")
        if not video_id or not title:
            return None

        artists = item.get("artists") or []
        artist_names = [a.get("name", "").strip() for a in artists if isinstance(a, dict) and a.get("name")]
        artist = ", ".join(artist_names) if artist_names else "Unknown Artist"
        artist_browse_id = next(
            (str(a["id"]).strip() for a in artists if isinstance(a, dict) and a.get("id")),
            None,
        )

        album_obj = item.get("album")
        album = album_obj.get("name") if isinstance(album_obj, dict) else None
        album_browse_id = (
            str(album_obj["id"]).strip()
            if isinstance(album_obj, dict) and album_obj.get("id")
            else None
        )

        duration_raw = (
            item.get("duration_seconds")
            if item.get("duration_seconds") is not None
            else (item.get("length") if item.get("length") is not None else item.get("duration"))
        )
        duration_ms = parse_duration_ms(duration_raw)

        thumbnails = item.get("thumbnails") or item.get("thumbnail")
        cover_url = self._pick_best_thumbnail(thumbnails if isinstance(thumbnails, list) else None)

        return SearchTrackResult(
            sourceProvider=SourceProvider.YOUTUBE,
            externalId=str(video_id),
            title=str(title).strip(),
            artist=artist,
            artistBrowseId=artist_browse_id,
            album=str(album).strip() if album else None,
            albumBrowseId=album_browse_id,
            durationMs=duration_ms,
            coverUrl=cover_url,
            sourceUrl=f"https://www.youtube.com/watch?v={video_id}",
        )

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
            artist_browse_id = next(
                (str(a["id"]).strip() for a in artists if isinstance(a, dict) and a.get("id")),
                None,
            )

            album_obj = item.get("album")
            album = album_obj.get("name") if isinstance(album_obj, dict) else None
            album_browse_id = (
                str(album_obj["id"]).strip()
                if isinstance(album_obj, dict) and album_obj.get("id")
                else None
            )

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
                    artistBrowseId=artist_browse_id,
                    album=str(album).strip() if album else None,
                    albumBrowseId=album_browse_id,
                    durationMs=duration_ms,
                    coverUrl=cover_url,
                    sourceUrl=f"https://www.youtube.com/watch?v={video_id}",
                )
            )
            if len(results) >= limit:
                break

        return results

    def _search_ytdlp_fallback(self, query: str, limit: int) -> list[SearchTrackResult]:
        ydl_opts = self._build_ytdlp_opts(
            {
                "quiet": True,
                "no_warnings": True,
                "extract_flat": "in_playlist",
                "skip_download": True,
                "default_search": f"ytsearch{limit}",
            }
        )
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
        ydl_opts = self._build_ytdlp_opts(
            {
                "format": "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio/best",
                "noplaylist": True,
                "quiet": True,
                "no_warnings": True,
                "skip_download": True,
            }
        )
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(target_url, download=False)

        if not info:
            raise RuntimeError(f"yt-dlp returned empty metadata for {target_url}")

        selected = select_audio_format(info)
        return build_resolved_stream_info(selected)

    # -------------------------------------------------------------------------
    # Rich Metadata & Explore helpers (v1.4)
    # -------------------------------------------------------------------------

    async def fetch_lyrics_raw(self, external_id: str) -> dict[str, Any] | None:
        return await asyncio.to_thread(self._fetch_lyrics_sync, external_id)

    async def find_video_id_by_query(self, query: str) -> str | None:
        return await asyncio.to_thread(self._find_video_id_sync, query)

    async def get_search_suggestions(self, query: str) -> list[str]:
        return await asyncio.to_thread(self._get_search_suggestions_sync, query)

    async def get_artist_raw(self, browse_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._ytmusic.get_artist, browse_id)

    async def get_album_raw(self, browse_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._ytmusic.get_album, browse_id)

    async def get_charts_raw(self, country: str = "PL") -> dict[str, Any]:
        return await asyncio.to_thread(self._ytmusic.get_charts, country)

    async def get_mood_categories_raw(self) -> dict[str, Any]:
        return await asyncio.to_thread(self._ytmusic.get_mood_categories)

    async def get_mood_playlists_raw(self, params: str) -> list[dict[str, Any]]:
        result = await asyncio.to_thread(self._ytmusic.get_mood_playlists, params)
        return result if isinstance(result, list) else []

    async def get_playlist_raw(self, playlist_id: str, limit: int = 50) -> dict[str, Any]:
        return await asyncio.to_thread(self._get_playlist_sync, playlist_id, limit)

    async def search_playlists_raw(self, query: str, limit: int = 8) -> list[dict[str, Any]]:
        result = await asyncio.to_thread(self._search_playlists_sync, query, limit)
        return result if isinstance(result, list) else []

    def _get_playlist_sync(self, playlist_id: str, limit: int) -> dict[str, Any]:
        try:
            return self._ytmusic.get_playlist(playlist_id, limit=limit)
        except Exception:
            if playlist_id.startswith("VL") and len(playlist_id) > 2:
                return self._ytmusic.get_playlist(playlist_id[2:], limit=limit)
            raise

    def _search_playlists_sync(self, query: str, limit: int) -> list[dict[str, Any]]:
        raw = self._ytmusic.search(query, filter="playlists", limit=limit)
        return [item for item in (raw or []) if isinstance(item, dict)]

    def _fetch_lyrics_sync(self, external_id: str) -> dict[str, Any] | None:
        watch = self._ytmusic.get_watch_playlist(videoId=external_id, limit=1)
        lyrics_browse_id = (watch or {}).get("lyrics")
        if not lyrics_browse_id:
            return None
        try:
            return self._ytmusic.get_lyrics(lyrics_browse_id, timestamps=True)
        except TypeError:
            # Older ytmusicapi versions without `timestamps` kwarg
            return self._ytmusic.get_lyrics(lyrics_browse_id)

    def _find_video_id_sync(self, query: str) -> str | None:
        items = self._ytmusic.search(query, filter="songs", limit=3) or []
        for item in items:
            vid = item.get("videoId")
            if vid:
                return str(vid)
        return None

    def _get_search_suggestions_sync(self, query: str) -> list[str]:
        raw = self._ytmusic.get_search_suggestions(query)
        if not isinstance(raw, list):
            return []
        out: list[str] = []
        seen: set[str] = set()
        for entry in raw:
            text = entry.get("text") if isinstance(entry, dict) else str(entry)
            cleaned = (text or "").strip()
            if cleaned and cleaned.lower() not in seen:
                seen.add(cleaned.lower())
                out.append(cleaned)
        return out

    @staticmethod
    def _pick_best_thumbnail(thumbnails: list[dict[str, Any]] | None) -> str | None:
        if not thumbnails:
            return None
        valid = [t for t in thumbnails if t.get("url")]
        if not valid:
            return None
        valid.sort(key=lambda t: int(t.get("width") or 0) * int(t.get("height") or 0), reverse=True)
        return str(valid[0]["url"])
