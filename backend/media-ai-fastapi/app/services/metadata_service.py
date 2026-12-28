from __future__ import annotations

import asyncio
import hashlib
import logging
from typing import Any

from fastapi import HTTPException, status

from app.adapters.base import parse_duration_ms
from app.adapters.youtube import YouTubeAdapter
from app.core.config import Settings
from app.core.redis_client import RedisCache
from app.models.schemas import (
    AlbumDetailResponse,
    ArtistAlbumSummary,
    ArtistDetailResponse,
    ChartArtistSummary,
    ChartTrackItem,
    ExploreChartsResponse,
    ExplorePlaylistDetailResponse,
    LyricsResponse,
    MoodCategoriesResponse,
    MoodCategoryItem,
    MoodCategorySection,
    MoodPlaylistsResponse,
    MoodPlaylistSummary,
    PopularPlaylistItem,
    PopularPlaylistSection,
    PopularPlaylistsResponse,
    RelatedArtistSummary,
    SearchSuggestionsResponse,
    SearchTrackResult,
    SourceProvider,
    SyncedLyricLine,
)

logger = logging.getLogger(__name__)

LYRICS_NOT_FOUND_SENTINEL = {"_status": "NOT_FOUND"}


def _pick_best_thumbnail(thumbnails: Any) -> str | None:
    if not isinstance(thumbnails, list) or not thumbnails:
        return None
    valid = [t for t in thumbnails if isinstance(t, dict) and t.get("url")]
    if not valid:
        return None
    valid.sort(
        key=lambda t: int(t.get("width") or 0) * int(t.get("height") or 0),
        reverse=True,
    )
    return str(valid[0]["url"])


def _extract_items(section: Any) -> list[Any]:
    if isinstance(section, list):
        return section
    if isinstance(section, dict):
        items = section.get("items")
        if isinstance(items, list):
            return items
        results = section.get("results")
        if isinstance(results, list):
            return results
    return []


def _extract_artists(raw_artists: Any) -> tuple[str, str | None]:
    if not isinstance(raw_artists, list):
        return "Unknown Artist", None
    names: list[str] = []
    first_id: str | None = None
    for entry in raw_artists:
        if isinstance(entry, dict):
            name = str(entry.get("name") or "").strip()
            if name:
                names.append(name)
            if first_id is None and entry.get("id"):
                first_id = str(entry["id"]).strip()
    return (", ".join(names) if names else "Unknown Artist"), first_id


def _parse_lyric_lines(raw_lyrics: Any) -> tuple[str | None, list[SyncedLyricLine]]:
    if raw_lyrics is None:
        return None, []

    if isinstance(raw_lyrics, str):
        cleaned = raw_lyrics.strip()
        return (cleaned if cleaned else None), []

    if isinstance(raw_lyrics, list):
        synced: list[SyncedLyricLine] = []
        plain_parts: list[str] = []
        for entry in raw_lyrics:
            if isinstance(entry, dict):
                text = str(entry.get("text") or "").strip()
                start_raw = entry.get("start_time", entry.get("startTimeMs"))
                end_raw = entry.get("end_time", entry.get("endTimeMs"))
            else:
                text = str(getattr(entry, "text", "") or "").strip()
                start_raw = getattr(entry, "start_time", None)
                end_raw = getattr(entry, "end_time", None)

            if not text:
                continue
            plain_parts.append(text)
            if start_raw is not None:
                try:
                    start_ms = max(0, int(start_raw))
                    end_ms = max(start_ms, int(end_raw)) if end_raw is not None else None
                    synced.append(
                        SyncedLyricLine(
                            startTimeMs=start_ms,
                            endTimeMs=end_ms,
                            text=text,
                        )
                    )
                except (TypeError, ValueError):
                    pass

        plain = "\n".join(plain_parts) if plain_parts else None
        return plain, synced

    return None, []


class MetadataService:
    """
    Rich metadata & Explore service backed by `ytmusicapi` with aggressive Redis caching:
    - Charts & Moods: 6 hours
    - Artist & Album: 24 hours
    - Lyrics (found): 7 days; Lyrics (NOT_FOUND negative cache): 24 hours
    - Search suggestions: 1 hour
    """

    def __init__(
        self,
        settings: Settings,
        redis_cache: RedisCache,
        youtube_adapter: YouTubeAdapter,
    ) -> None:
        self._settings = settings
        self._redis = redis_cache
        self._yt = youtube_adapter

    # -------------------------------------------------------------------------
    # Lyrics (7d positive / 24h NOT_FOUND negative cache)
    # -------------------------------------------------------------------------

    async def get_lyrics(self, external_id: str) -> LyricsResponse:
        ext_id = external_id.strip()
        if not ext_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="external_id is required",
            )

        cache_key = f"sonus:meta:lyrics:{ext_id}"
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            if isinstance(cached, dict) and cached.get("_status") == "NOT_FOUND":
                return LyricsResponse(externalId=ext_id, found=False)
            return LyricsResponse.model_validate(cached)

        try:
            raw = await self._yt.fetch_lyrics_raw(ext_id)
        except Exception as exc:
            logger.warning("ytmusicapi lyrics lookup failed for %s: %s", ext_id, exc)
            raw = None

        if not raw:
            await self._safe_cache_set(
                cache_key,
                LYRICS_NOT_FOUND_SENTINEL,
                self._settings.cache_ttl_lyrics_not_found_seconds,
            )
            return LyricsResponse(externalId=ext_id, found=False)

        plain_lyrics, synced_lyrics = _parse_lyric_lines(raw.get("lyrics"))
        if not plain_lyrics and not synced_lyrics:
            await self._safe_cache_set(
                cache_key,
                LYRICS_NOT_FOUND_SENTINEL,
                self._settings.cache_ttl_lyrics_not_found_seconds,
            )
            return LyricsResponse(externalId=ext_id, found=False)

        source = raw.get("source")
        response = LyricsResponse(
            externalId=ext_id,
            found=True,
            hasTimestamps=bool(raw.get("hasTimestamps")) or len(synced_lyrics) > 0,
            plainLyrics=plain_lyrics,
            syncedLyrics=synced_lyrics,
            source=str(source).strip() if source else None,
        )
        await self._safe_cache_set(
            cache_key,
            response.model_dump(mode="json"),
            self._settings.cache_ttl_lyrics_seconds,
        )
        return response

    async def search_lyrics_by_metadata(
        self, artist: str, title: str
    ) -> LyricsResponse:
        query = f"{artist.strip()} {title.strip()}".strip()
        if not query:
            return LyricsResponse(externalId="", found=False)

        digest = hashlib.sha256(query.lower().encode("utf-8")).hexdigest()[:24]
        cache_key = f"sonus:meta:lyrics_match:{digest}"
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            if isinstance(cached, dict) and cached.get("_status") == "NOT_FOUND":
                return LyricsResponse(externalId="", found=False)
            return LyricsResponse.model_validate(cached)

        try:
            matched_video_id = await self._yt.find_video_id_by_query(query)
        except Exception as exc:
            logger.warning("ytmusicapi match lookup for lyrics failed (%s): %s", query, exc)
            matched_video_id = None

        if not matched_video_id:
            await self._safe_cache_set(
                cache_key,
                LYRICS_NOT_FOUND_SENTINEL,
                self._settings.cache_ttl_lyrics_not_found_seconds,
            )
            return LyricsResponse(externalId="", found=False)

        result = await self.get_lyrics(matched_video_id)
        if result.found:
            await self._safe_cache_set(
                cache_key,
                result.model_dump(mode="json"),
                self._settings.cache_ttl_lyrics_seconds,
            )
        else:
            await self._safe_cache_set(
                cache_key,
                LYRICS_NOT_FOUND_SENTINEL,
                self._settings.cache_ttl_lyrics_not_found_seconds,
            )
        return result

    # -------------------------------------------------------------------------
    # Search Suggestions (1h cache)
    # -------------------------------------------------------------------------

    async def get_search_suggestions(self, query: str) -> SearchSuggestionsResponse:
        cleaned = query.strip()
        if not cleaned:
            return SearchSuggestionsResponse(query="", suggestions=[])

        digest = hashlib.sha256(cleaned.lower().encode("utf-8")).hexdigest()[:24]
        cache_key = f"sonus:meta:suggestions:{digest}"
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            return SearchSuggestionsResponse.model_validate(cached)

        try:
            suggestions = await self._yt.get_search_suggestions(cleaned)
        except Exception as exc:
            logger.warning("ytmusicapi search suggestions failed for '%s': %s", cleaned, exc)
            suggestions = []

        response = SearchSuggestionsResponse(query=cleaned, suggestions=suggestions[:10])
        await self._safe_cache_set(
            cache_key,
            response.model_dump(mode="json"),
            self._settings.cache_ttl_suggestions_seconds,
        )
        return response

    # -------------------------------------------------------------------------
    # Artist Detail (24h cache)
    # -------------------------------------------------------------------------

    async def get_artist(self, browse_id: str) -> ArtistDetailResponse:
        bid = browse_id.strip()
        if not bid:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="browse_id is required",
            )

        cache_key = f"sonus:meta:artist:{bid}"
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            return ArtistDetailResponse.model_validate(cached)

        try:
            raw = await self._yt.get_artist_raw(bid)
        except Exception as exc:
            logger.warning("ytmusicapi get_artist failed for %s: %s", bid, exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to fetch artist metadata for {bid}",
            ) from exc

        if not isinstance(raw, dict) or not raw.get("name"):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Artist not found: {bid}",
            )

        artist_name = str(raw["name"]).strip()
        thumbnails = raw.get("thumbnails")
        banner_url = _pick_best_thumbnail(thumbnails)
        thumbnail_url = banner_url

        top_songs: list[SearchTrackResult] = []
        for item in _extract_items(raw.get("songs")):
            mapped = self._map_track_item(item, default_artist=artist_name, default_artist_id=bid)
            if mapped:
                top_songs.append(mapped)

        albums = self._map_artist_releases(_extract_items(raw.get("albums")), "ALBUM")
        singles = self._map_artist_releases(_extract_items(raw.get("singles")), "SINGLE")

        related: list[RelatedArtistSummary] = []
        for entry in _extract_items(raw.get("related")):
            if not isinstance(entry, dict) or not entry.get("browseId") or not entry.get("title"):
                continue
            related.append(
                RelatedArtistSummary(
                    browseId=str(entry["browseId"]).strip(),
                    name=str(entry["title"]).strip(),
                    subscribers=str(entry["subscribers"]).strip()
                    if entry.get("subscribers")
                    else None,
                    thumbnailUrl=_pick_best_thumbnail(entry.get("thumbnails")),
                )
            )

        response = ArtistDetailResponse(
            browseId=bid,
            name=artist_name,
            description=str(raw["description"]).strip() if raw.get("description") else None,
            subscribers=str(raw["subscribers"]).strip() if raw.get("subscribers") else None,
            bannerUrl=banner_url,
            thumbnailUrl=thumbnail_url,
            topTracks=top_songs,
            topSongs=top_songs,
            albums=albums,
            singles=singles,
            relatedArtists=related,
        )
        await self._safe_cache_set(
            cache_key,
            response.model_dump(mode="json"),
            self._settings.cache_ttl_artist_seconds,
        )
        return response

    # -------------------------------------------------------------------------
    # Album Detail (24h cache)
    # -------------------------------------------------------------------------

    async def get_album(self, browse_id: str) -> AlbumDetailResponse:
        bid = browse_id.strip()
        if not bid:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="browse_id is required",
            )

        cache_key = f"sonus:meta:album:{bid}"
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            return AlbumDetailResponse.model_validate(cached)

        try:
            raw = await self._yt.get_album_raw(bid)
        except Exception as exc:
            logger.warning("ytmusicapi get_album failed for %s: %s", bid, exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to fetch album metadata for {bid}",
            ) from exc

        if not isinstance(raw, dict) or not raw.get("title"):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Album not found: {bid}",
            )

        album_title = str(raw["title"]).strip()
        album_artist, album_artist_id = _extract_artists(raw.get("artists"))
        cover_url = _pick_best_thumbnail(raw.get("thumbnails"))

        tracks: list[SearchTrackResult] = []
        for item in raw.get("tracks") or []:
            mapped = self._map_track_item(
                item,
                default_artist=album_artist,
                default_artist_id=album_artist_id,
                default_album=album_title,
                default_album_id=bid,
                default_cover=cover_url,
            )
            if mapped:
                tracks.append(mapped)

        response = AlbumDetailResponse(
            browseId=bid,
            title=album_title,
            artist=album_artist,
            artistBrowseId=album_artist_id,
            year=str(raw["year"]).strip() if raw.get("year") else None,
            description=str(raw["description"]).strip() if raw.get("description") else None,
            trackCount=int(raw.get("trackCount") or len(tracks)),
            duration=str(raw["duration"]).strip() if raw.get("duration") else None,
            coverUrl=cover_url,
            tracks=tracks,
        )
        await self._safe_cache_set(
            cache_key,
            response.model_dump(mode="json"),
            self._settings.cache_ttl_album_seconds,
        )
        return response

    # -------------------------------------------------------------------------
    # Explore: Charts, Moods & Playlists (6h cache)
    # -------------------------------------------------------------------------

    async def get_charts(self, country: str = "PL") -> ExploreChartsResponse:
        code = (country or "PL").strip().upper()
        if len(code) != 2 or not code.isalpha():
            code = "ZZ"

        cache_key = f"sonus:meta:charts:{code}"
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            return ExploreChartsResponse.model_validate(cached)

        try:
            raw = await self._yt.get_charts_raw(code)
        except Exception as exc:
            logger.warning("ytmusicapi get_charts failed for %s: %s", code, exc)
            raw = None
            if code != "ZZ":
                try:
                    raw = await self._yt.get_charts_raw("ZZ")
                except Exception as fallback_exc:
                    logger.warning("ytmusicapi get_charts global fallback failed: %s", fallback_exc)

        songs: list[ChartTrackItem] = []
        trending: list[ChartTrackItem] = []
        artists: list[ChartArtistSummary] = []

        if isinstance(raw, dict):
            songs_raw = _extract_items(raw.get("songs"))
            videos_raw = _extract_items(raw.get("videos"))
            trending_raw = _extract_items(raw.get("trending"))
            artists_raw = _extract_items(raw.get("artists"))

            songs = self._map_chart_tracks(songs_raw)
            trending = self._map_chart_tracks(trending_raw or videos_raw)

            # Some countries return songs inside `videos` or `trending` when `songs` is empty
            if not songs and (videos_raw or trending_raw):
                songs = self._map_chart_tracks(videos_raw or trending_raw)

            for entry in artists_raw:
                if not isinstance(entry, dict) or not entry.get("browseId") or not entry.get("title"):
                    continue
                artists.append(
                    ChartArtistSummary(
                        browseId=str(entry["browseId"]).strip(),
                        name=str(entry["title"]).strip(),
                        subscribers=str(entry["subscribers"]).strip()
                        if entry.get("subscribers")
                        else None,
                        rank=str(entry["rank"]).strip() if entry.get("rank") is not None else None,
                        trend=str(entry["trend"]).strip() if entry.get("trend") else None,
                        thumbnailUrl=_pick_best_thumbnail(entry.get("thumbnails")),
                    )
                )

        # Fallback to ytmusicapi top hits search if YouTube Music charts returned empty/errored
        if not songs:
            try:
                query = "top hits polska" if code == "PL" else f"top hits {code}" if code != "ZZ" else "top global hits"
                fallback_tracks = await self._yt.search(query, 20)
                songs = [
                    ChartTrackItem(**t.model_dump(), rank=str(idx + 1), trend="neutral")
                    for idx, t in enumerate(fallback_tracks)
                ]
            except Exception as search_exc:
                logger.warning("Fallback chart search failed for %s: %s", code, search_exc)

        if not artists and songs:
            seen_artists: set[str] = set()
            for idx, song in enumerate(songs):
                if song.artistBrowseId and song.artistBrowseId not in seen_artists:
                    seen_artists.add(song.artistBrowseId)
                    artists.append(
                        ChartArtistSummary(
                            browseId=song.artistBrowseId,
                            name=song.artist.split(",")[0].strip(),
                            rank=str(len(artists) + 1),
                            trend="neutral",
                            thumbnailUrl=song.coverUrl,
                        )
                    )
                if len(artists) >= 10:
                    break

        response = ExploreChartsResponse(
            country=code,
            songs=songs,
            trending=trending,
            artists=artists,
        )
        await self._safe_cache_set(
            cache_key,
            response.model_dump(mode="json"),
            self._settings.cache_ttl_charts_seconds,
        )
        return response

    async def get_mood_categories(self) -> MoodCategoriesResponse:
        cache_key = "sonus:meta:mood_categories"
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            return MoodCategoriesResponse.model_validate(cached)

        try:
            raw = await self._yt.get_mood_categories_raw()
        except Exception as exc:
            logger.warning("ytmusicapi get_mood_categories failed: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to fetch mood categories",
            ) from exc

        sections: list[MoodCategorySection] = []
        if isinstance(raw, dict):
            for section_title, entries in raw.items():
                if not isinstance(entries, list):
                    continue
                items: list[MoodCategoryItem] = []
                for entry in entries:
                    if not isinstance(entry, dict):
                        continue
                    title = str(entry.get("title") or "").strip()
                    params = str(entry.get("params") or "").strip()
                    if title and params:
                        items.append(MoodCategoryItem(title=title, params=params))
                if items:
                    sections.append(
                        MoodCategorySection(title=str(section_title).strip(), items=items)
                    )

        response = MoodCategoriesResponse(sections=sections)
        await self._safe_cache_set(
            cache_key,
            response.model_dump(mode="json"),
            self._settings.cache_ttl_moods_seconds,
        )
        return response

    async def get_mood_playlists(self, params: str) -> MoodPlaylistsResponse:
        cleaned = params.strip()
        if not cleaned:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="params is required",
            )

        digest = hashlib.sha256(cleaned.encode("utf-8")).hexdigest()[:24]
        cache_key = f"sonus:meta:mood_playlists:{digest}"
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            return MoodPlaylistsResponse.model_validate(cached)

        try:
            raw_list = await self._yt.get_mood_playlists_raw(cleaned)
        except Exception as exc:
            logger.warning("ytmusicapi get_mood_playlists failed for %s: %s", cleaned, exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to fetch mood playlists",
            ) from exc

        playlists: list[MoodPlaylistSummary] = []
        for entry in raw_list:
            if not isinstance(entry, dict):
                continue
            pl_id = str(entry.get("playlistId") or "").strip()
            title = str(entry.get("title") or "").strip()
            if not pl_id or not title:
                continue
            author_raw = entry.get("author")
            if isinstance(author_raw, list):
                author = ", ".join(
                    str(a.get("name", "")).strip()
                    for a in author_raw
                    if isinstance(a, dict) and a.get("name")
                ) or None
            elif isinstance(author_raw, dict):
                author = str(author_raw.get("name") or "").strip() or None
            elif isinstance(author_raw, str):
                author = author_raw.strip() or None
            else:
                author = None

            playlists.append(
                MoodPlaylistSummary(
                    playlistId=pl_id,
                    title=title,
                    description=str(entry["description"]).strip()
                    if entry.get("description")
                    else None,
                    author=author,
                    thumbnailUrl=_pick_best_thumbnail(entry.get("thumbnails")),
                )
            )

        response = MoodPlaylistsResponse(params=cleaned, playlists=playlists)
        await self._safe_cache_set(
            cache_key,
            response.model_dump(mode="json"),
            self._settings.cache_ttl_moods_seconds,
        )
        return response

    async def get_explore_playlist(
        self, playlist_id: str, limit: int = 50
    ) -> ExplorePlaylistDetailResponse:
        pid = playlist_id.strip()
        if not pid:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="playlist_id is required",
            )

        cache_key = f"sonus:meta:explore_playlist:{pid}:{limit}"
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            return ExplorePlaylistDetailResponse.model_validate(cached)

        try:
            raw = await self._yt.get_playlist_raw(pid, limit=limit)
        except Exception as exc:
            logger.warning("ytmusicapi get_playlist failed for %s: %s", pid, exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to fetch playlist {pid}",
            ) from exc

        if not isinstance(raw, dict):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Playlist not found: {pid}",
            )

        tracks: list[SearchTrackResult] = []
        for item in raw.get("tracks") or []:
            mapped = self._map_track_item(item)
            if mapped:
                tracks.append(mapped)

        author_obj = raw.get("author")
        author = (
            str(author_obj.get("name")).strip()
            if isinstance(author_obj, dict) and author_obj.get("name")
            else (str(author_obj).strip() if isinstance(author_obj, str) else None)
        )

        cover_url = _pick_best_thumbnail(raw.get("thumbnails")) or (
            tracks[0].coverUrl if tracks else None
        )
        raw_track_count = raw.get("trackCount")
        try:
            track_count = int(raw_track_count) if raw_track_count is not None else len(tracks)
        except (TypeError, ValueError):
            track_count = len(tracks)

        response = ExplorePlaylistDetailResponse(
            playlistId=pid,
            title=str(raw.get("title") or "Playlista").strip(),
            description=str(raw["description"]).strip() if raw.get("description") else None,
            author=author,
            coverUrl=cover_url,
            trackCount=track_count if track_count > 0 else len(tracks),
            tracks=tracks,
        )
        await self._safe_cache_set(
            cache_key,
            response.model_dump(mode="json"),
            self._settings.cache_ttl_moods_seconds,
        )
        return response

    async def get_popular_playlists(self, country: str = "PL") -> PopularPlaylistsResponse:
        code = (country or "PL").strip().upper()
        if len(code) != 2 or not code.isalpha():
            code = "PL"

        cache_key = f"sonus:meta:popular_playlists:{code}"
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            return PopularPlaylistsResponse.model_validate(cached)

        seen_playlist_ids: set[str] = set()
        sections: list[PopularPlaylistSection] = []

        # 1. Charts section ("Top w Polsce" / "Globalne listy przebojów" / "Top {code}")
        top_playlists = await self._collect_chart_playlists(code, seen_playlist_ids)
        if top_playlists:
            section_title = (
                "Top w Polsce"
                if code == "PL"
                else ("Globalne listy przebojów" if code == "ZZ" else f"Top w regionie ({code})")
            )
            sections.append(
                PopularPlaylistSection(
                    id="top-charts",
                    title=section_title,
                    subtitle="Najpopularniejsze listy przebojów i zestawienia hitów",
                    playlists=top_playlists,
                )
            )

        # 2. Mood & Genre curated sections from get_mood_categories + get_mood_playlists
        mood_categories: MoodCategoriesResponse | None = None
        try:
            mood_categories = await self.get_mood_categories()
        except Exception as exc:
            logger.warning("Popular playlists mood categories lookup failed: %s", exc)

        if mood_categories and mood_categories.sections:
            mood_picks, genre_picks = self._select_featured_mood_categories(mood_categories.sections)

            if mood_picks:
                mood_items = await self._fetch_playlists_for_categories(
                    mood_picks, seen_playlist_ids, per_category=4, max_total=12
                )
                if mood_items:
                    sections.append(
                        PopularPlaylistSection(
                            id="popular-moods",
                            title="Popularne nastroje",
                            subtitle="Składanki dopasowane do chwili i energii",
                            playlists=mood_items,
                        )
                    )

            if genre_picks:
                genre_items = await self._fetch_playlists_for_categories(
                    genre_picks, seen_playlist_ids, per_category=4, max_total=12
                )
                if genre_items:
                    sections.append(
                        PopularPlaylistSection(
                            id="popular-genres",
                            title="Popularne gatunki",
                            subtitle="Najchętniej słuchane playlisty gatunkowe",
                            playlists=genre_items,
                        )
                    )

        response = PopularPlaylistsResponse(country=code, sections=sections)
        await self._safe_cache_set(
            cache_key,
            response.model_dump(mode="json"),
            self._settings.cache_ttl_charts_seconds,
        )
        return response

    async def _collect_chart_playlists(
        self, country: str, seen_ids: set[str]
    ) -> list[PopularPlaylistItem]:
        playlists: list[PopularPlaylistItem] = []
        region_label = "Polska" if country == "PL" else ("Global" if country == "ZZ" else country)

        def _append_playlist(item: PopularPlaylistItem) -> None:
            pid = item.playlistId.strip()
            if not pid or pid in seen_ids:
                return
            seen_ids.add(pid)
            playlists.append(item)

        def _extract_from_charts_raw(raw: Any, badge_label: str, suffix: str) -> None:
            if not isinstance(raw, dict):
                return
            specs = [
                ("songs", f"Top 100 Utworów — {suffix}", "Najpopularniejsze utwory tego tygodnia"),
                ("videos", f"Top 100 Teledysków — {suffix}", "Najchętniej odtwarzane klipy"),
                ("trending", f"Na czasie — {suffix}", "Nowości i najszybciej rosnące hity"),
            ]
            for key, default_title, default_desc in specs:
                block = raw.get(key)
                if not isinstance(block, dict):
                    continue
                pl_id = str(block.get("playlist") or block.get("playlistId") or "").strip()
                if not pl_id:
                    continue
                items = _extract_items(block)
                thumb = None
                for entry in items:
                    if isinstance(entry, dict):
                        thumb = _pick_best_thumbnail(entry.get("thumbnails") or entry.get("thumbnail"))
                        if thumb:
                            break
                _append_playlist(
                    PopularPlaylistItem(
                        playlistId=pl_id,
                        title=default_title,
                        description=default_desc,
                        author="YouTube Music Charts",
                        thumbnailUrl=thumb,
                        trackCount=len(items) if items else None,
                        badge=badge_label,
                    )
                )

            # Some ytmusicapi chart responses expose a `genres` or `playlists` list directly
            for extra_key in ("genres", "playlists"):
                for entry in _extract_items(raw.get(extra_key)):
                    if not isinstance(entry, dict):
                        continue
                    pl_id = str(entry.get("playlistId") or entry.get("playlist") or "").strip()
                    title = str(entry.get("title") or "").strip()
                    if not pl_id or not title:
                        continue
                    _append_playlist(
                        PopularPlaylistItem(
                            playlistId=pl_id,
                            title=title,
                            description=str(entry["description"]).strip()
                            if entry.get("description")
                            else None,
                            author="YouTube Music Charts",
                            thumbnailUrl=_pick_best_thumbnail(entry.get("thumbnails")),
                            badge=badge_label,
                        )
                    )

        try:
            raw_region = await self._yt.get_charts_raw(country)
            _extract_from_charts_raw(raw_region, f"Top {country}", region_label)
        except Exception as exc:
            logger.warning("Popular playlists chart fetch failed for %s: %s", country, exc)

        if country != "ZZ" and len(playlists) < 4:
            try:
                raw_global = await self._yt.get_charts_raw("ZZ")
                _extract_from_charts_raw(raw_global, "Global", "Świat")
            except Exception as exc:
                logger.warning("Popular playlists global chart fetch failed: %s", exc)

        # Supplement with curated chart/top-hits playlists search if charts returned few playlist IDs
        if len(playlists) < 6:
            query = (
                "Top Hits Polska"
                if country == "PL"
                else ("Global Top Hits" if country == "ZZ" else f"Top Hits {country}")
            )
            try:
                searched = await self._yt.search_playlists_raw(query, limit=8)
                for entry in searched:
                    pl_id = str(entry.get("browseId") or entry.get("playlistId") or "").strip()
                    title = str(entry.get("title") or "").strip()
                    if not pl_id or not title:
                        continue
                    author_raw = entry.get("author")
                    if isinstance(author_raw, list):
                        author = ", ".join(
                            str(a.get("name", "")).strip()
                            for a in author_raw
                            if isinstance(a, dict) and a.get("name")
                        ) or None
                    elif isinstance(author_raw, str):
                        author = author_raw.strip() or None
                    else:
                        author = None
                    count_raw = entry.get("itemCount")
                    try:
                        track_count = int(str(count_raw).split()[0]) if count_raw else None
                    except (TypeError, ValueError):
                        track_count = None
                    _append_playlist(
                        PopularPlaylistItem(
                            playlistId=pl_id,
                            title=title,
                            description=None,
                            author=author or "YouTube Music",
                            thumbnailUrl=_pick_best_thumbnail(entry.get("thumbnails")),
                            trackCount=track_count,
                            badge=f"Top {country}",
                        )
                    )
                    if len(playlists) >= 8:
                        break
            except Exception as exc:
                logger.warning("Popular playlists fallback search failed for %s: %s", country, exc)

        return playlists[:10]

    @staticmethod
    def _select_featured_mood_categories(
        sections: list[MoodCategorySection],
    ) -> tuple[list[MoodCategoryItem], list[MoodCategoryItem]]:
        mood_keywords = (
            "chill",
            "relaks",
            "focus",
            "skupienie",
            "workout",
            "trening",
            "party",
            "impreza",
            "feel good",
            "energ",
            "commute",
            "sen",
            "sleep",
        )
        genre_keywords = (
            "pop",
            "hip-hop",
            "hip hop",
            "rap",
            "rock",
            "electronic",
            "elektron",
            "dance",
            "indie",
            "polsk",
            "r&b",
            "jazz",
        )

        mood_source = sections[0].items if sections else []
        genre_source = (
            [item for sec in sections[1:] for item in sec.items]
            if len(sections) > 1
            else []
        )

        def _pick(pool: list[MoodCategoryItem], keywords: tuple[str, ...], limit: int) -> list[MoodCategoryItem]:
            chosen: list[MoodCategoryItem] = []
            used_params: set[str] = set()
            for item in pool:
                low = item.title.lower()
                if any(kw in low for kw in keywords) and item.params not in used_params:
                    chosen.append(item)
                    used_params.add(item.params)
                    if len(chosen) >= limit:
                        return chosen
            for item in pool:
                if item.params not in used_params:
                    chosen.append(item)
                    used_params.add(item.params)
                    if len(chosen) >= limit:
                        break
            return chosen

        return _pick(mood_source, mood_keywords, 3), _pick(genre_source, genre_keywords, 3)

    async def _fetch_playlists_for_categories(
        self,
        categories: list[MoodCategoryItem],
        seen_ids: set[str],
        *,
        per_category: int = 4,
        max_total: int = 12,
    ) -> list[PopularPlaylistItem]:
        results = await asyncio.gather(
            *(self.get_mood_playlists(cat.params) for cat in categories),
            return_exceptions=True,
        )
        items: list[PopularPlaylistItem] = []
        for cat, res in zip(categories, results):
            if isinstance(res, Exception) or not isinstance(res, MoodPlaylistsResponse):
                logger.warning("Skipping mood category '%s' due to error: %s", cat.title, res)
                continue
            added_for_cat = 0
            for pl in res.playlists:
                if pl.playlistId in seen_ids:
                    continue
                seen_ids.add(pl.playlistId)
                items.append(
                    PopularPlaylistItem(
                        playlistId=pl.playlistId,
                        title=pl.title,
                        description=pl.description,
                        author=pl.author,
                        thumbnailUrl=pl.thumbnailUrl,
                        badge=cat.title,
                    )
                )
                added_for_cat += 1
                if added_for_cat >= per_category or len(items) >= max_total:
                    break
            if len(items) >= max_total:
                break
        return items

    # -------------------------------------------------------------------------
    # Internal mappers & resilient Redis helpers
    # -------------------------------------------------------------------------

    def _map_track_item(
        self,
        item: Any,
        *,
        default_artist: str = "Unknown Artist",
        default_artist_id: str | None = None,
        default_album: str | None = None,
        default_album_id: str | None = None,
        default_cover: str | None = None,
    ) -> SearchTrackResult | None:
        if not isinstance(item, dict):
            return None
        video_id = item.get("videoId")
        title = item.get("title")
        if not video_id or not title:
            return None

        artist_str, artist_id = _extract_artists(item.get("artists"))
        if artist_str == "Unknown Artist" and default_artist:
            artist_str = default_artist
        if artist_id is None:
            artist_id = default_artist_id

        album_obj = item.get("album")
        if isinstance(album_obj, dict):
            album_name = str(album_obj.get("name") or "").strip() or default_album
            album_id = str(album_obj.get("id") or "").strip() or default_album_id
        elif isinstance(album_obj, str):
            album_name = album_obj.strip() or default_album
            album_id = default_album_id
        else:
            album_name = default_album
            album_id = default_album_id

        duration_raw = (
            item.get("duration_seconds")
            if item.get("duration_seconds") is not None
            else (item.get("length") if item.get("length") is not None else item.get("duration"))
        )
        duration_ms = parse_duration_ms(duration_raw)

        cover_url = (
            _pick_best_thumbnail(item.get("thumbnails") or item.get("thumbnail"))
            or default_cover
        )

        return SearchTrackResult(
            sourceProvider=SourceProvider.YOUTUBE,
            externalId=str(video_id).strip(),
            title=str(title).strip(),
            artist=artist_str,
            artistBrowseId=artist_id,
            album=album_name,
            albumBrowseId=album_id,
            durationMs=duration_ms,
            coverUrl=cover_url,
            sourceUrl=f"https://www.youtube.com/watch?v={video_id}",
        )

    def _map_chart_tracks(self, raw_items: list[Any]) -> list[ChartTrackItem]:
        out: list[ChartTrackItem] = []
        seen: set[str] = set()
        for item in raw_items:
            mapped = self._map_track_item(item)
            if not mapped or mapped.externalId in seen:
                continue
            seen.add(mapped.externalId)
            rank_raw = item.get("rank") if isinstance(item, dict) else None
            trend_raw = item.get("trend") if isinstance(item, dict) else None
            out.append(
                ChartTrackItem(
                    **mapped.model_dump(),
                    rank=str(rank_raw).strip() if rank_raw is not None else None,
                    trend=str(trend_raw).strip() if trend_raw else None,
                )
            )
        return out

    @staticmethod
    def _map_artist_releases(
        raw_items: list[Any], default_type: str
    ) -> list[ArtistAlbumSummary]:
        out: list[ArtistAlbumSummary] = []
        for entry in raw_items:
            if not isinstance(entry, dict) or not entry.get("browseId") or not entry.get("title"):
                continue
            out.append(
                ArtistAlbumSummary(
                    browseId=str(entry["browseId"]).strip(),
                    title=str(entry["title"]).strip(),
                    year=str(entry["year"]).strip() if entry.get("year") else None,
                    thumbnailUrl=_pick_best_thumbnail(entry.get("thumbnails")),
                    type=str(entry.get("type") or default_type).strip().upper(),
                )
            )
        return out

    async def _safe_cache_get(self, key: str) -> Any | None:
        try:
            return await self._redis.get_json(key)
        except Exception as exc:
            logger.warning("Redis cache GET failed for %s: %s", key, exc)
            return None

    async def _safe_cache_set(self, key: str, value: Any, ttl_seconds: int) -> None:
        try:
            await self._redis.set_json(key, value, ttl_seconds=ttl_seconds)
        except Exception as exc:
            logger.warning("Redis cache SET failed for %s: %s", key, exc)
