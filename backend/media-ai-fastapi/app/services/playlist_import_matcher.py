from __future__ import annotations

import asyncio
import hashlib
import logging
import random
import re
import time
import unicodedata
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any
from uuid import UUID

from app.adapters.soundcloud import SoundCloudAdapter
from app.adapters.youtube import YouTubeAdapter
from app.core.config import Settings
from app.core.db import Database, TrackRecord
from app.core.redis_client import RedisCache
from app.models.schemas import SearchTrackResult

logger = logging.getLogger("sonus.import.matcher")

# Characters not decomposed by Unicode NFKD
_EXTRA_TRANSLITERATIONS = str.maketrans(
    {
        "ł": "l",
        "Ł": "l",
        "ø": "o",
        "Ø": "o",
        "đ": "d",
        "Đ": "d",
        "ß": "ss",
        "æ": "ae",
        "Æ": "ae",
        "œ": "oe",
        "Œ": "oe",
    }
)

# Parenthetical / bracketed noise tokens commonly appended to YouTube / Spotify titles
_NOISE_BRACKET_RE = re.compile(
    r"[\(\[\{]\s*(?:"
    r"official\s+(?:music\s+|lyric\s+|audio\s+|hd\s+|4k\s+)?(?:video|audio|visualizer|mv)|"
    r"music\s+video|lyric(?:s)?\s*(?:video)?|audio\s*(?:only|version)?|visualizer|"
    r"hd|hq|4k|uhd|explicit|clean|radio\s+edit|album\s+version|single\s+version|"
    r"(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?|"
    r"(?:feat\.?|ft\.?|featuring|with)\s+[^\)\]\}]+"
    r")\s*[\)\]\}]",
    re.IGNORECASE,
)

# Trailing "feat. X" / "ft. X" / "featuring X" outside brackets
_TRAILING_FEAT_RE = re.compile(
    r"\s+(?:feat\.?|ft\.?|featuring)\s+.+$",
    re.IGNORECASE,
)

# Trailing "- Remastered 2011" / "- Radio Edit" / "- Single Version"
_TRAILING_EDITION_RE = re.compile(
    r"\s*[-–—]\s*(?:(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?|radio\s+edit|single\s+version|album\s+version|explicit|clean)$",
    re.IGNORECASE,
)

_ARTIST_SPLIT_RE = re.compile(
    r"\s*(?:,|;|&|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bwith\b|\bx\b|/)\s*",
    re.IGNORECASE,
)

_NON_ALNUM_RE = re.compile(r"[^a-z0-9\s]+")
_MULTI_SPACE_RE = re.compile(r"\s+")

# Version modifiers that change the musical recording substantially
_VARIANT_KEYWORDS = (
    "remix",
    "live",
    "acoustic",
    "karaoke",
    "cover",
    "instrumental",
    "slowed",
    "sped up",
    "nightcore",
    "8d",
    "a cappella",
    "acapella",
    "mashup",
    "tribute",
    "lo-fi",
    "lofi",
    "piano version",
    "orchestral",
)


def strip_diacritics(text: str) -> str:
    if not text:
        return ""
    translated = text.translate(_EXTRA_TRANSLITERATIONS)
    decomposed = unicodedata.normalize("NFKD", translated)
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")


def normalize_title(raw: str | None) -> str:
    """
    Normalizes a track title for fuzzy matching:
    - lowercases and strips diacritics
    - removes noise parentheticals like (Official Video), [Lyrics], (Remastered), (feat. ...)
    - removes trailing 'feat. ...' / '- Remastered'
    - removes punctuation and collapses whitespace
    """
    if not raw:
        return ""
    text = strip_diacritics(raw).lower().strip()
    # Iteratively remove noise bracket expressions (handles multiple brackets)
    prev = None
    while prev != text:
        prev = text
        text = _NOISE_BRACKET_RE.sub(" ", text).strip()
    text = _TRAILING_FEAT_RE.sub("", text).strip()
    text = _TRAILING_EDITION_RE.sub("", text).strip()
    text = _NON_ALNUM_RE.sub(" ", text)
    return _MULTI_SPACE_RE.sub(" ", text).strip()


def normalize_artist(raw: str | None) -> str:
    """
    Normalizes an artist name string:
    - lowercases and strips diacritics
    - removes YouTube auto-generated '- Topic' / 'VEVO' channel suffixes
    - strips feat./ft. markers and punctuation
    """
    if not raw:
        return ""
    text = strip_diacritics(raw).lower().strip()
    text = re.sub(r"\s*[-–—]\s*topic$", "", text).strip()
    text = re.sub(r"\bvevo$", "", text).strip()
    text = re.sub(r"\b(?:feat\.?|ft\.?|featuring)\b", " ", text)
    text = _NON_ALNUM_RE.sub(" ", text)
    return _MULTI_SPACE_RE.sub(" ", text).strip()


def extract_primary_artist(raw: str | None) -> str:
    if not raw:
        return ""
    cleaned = strip_diacritics(raw).strip()
    parts = [p.strip() for p in _ARTIST_SPLIT_RE.split(cleaned) if p and p.strip()]
    if not parts:
        return normalize_artist(raw)
    return normalize_artist(parts[0])


def tokenize(normalized_text: str) -> list[str]:
    if not normalized_text:
        return []
    return [tok for tok in normalized_text.split(" ") if tok]


def _token_f1(tokens_a: set[str], tokens_b: set[str]) -> float:
    if not tokens_a or not tokens_b:
        return 0.0
    common = len(tokens_a & tokens_b)
    if common == 0:
        return 0.0
    precision = common / len(tokens_b)
    recall = common / len(tokens_a)
    return (2.0 * precision * recall) / (precision + recall)


def _sequence_ratio(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    return SequenceMatcher(None, a, b).ratio()


def _detect_variant_keywords(raw_text: str | None) -> set[str]:
    if not raw_text:
        return set()
    lowered = strip_diacritics(raw_text).lower()
    found: set[str] = set()
    for kw in _VARIANT_KEYWORDS:
        if re.search(rf"\b{re.escape(kw)}\b", lowered):
            found.add(kw)
    return found


@dataclass(slots=True)
class ScoreBreakdown:
    score: float
    title_score: float
    artist_score: float
    duration_delta_ms: int | None
    variant_penalty: float


def score_track_candidate(
    query_title: str,
    query_artist: str,
    query_duration_ms: int | None,
    cand_title: str,
    cand_artist: str,
    cand_duration_ms: int | None,
    *,
    is_official_song: bool = True,
    is_local_db: bool = False,
) -> ScoreBreakdown:
    """
    Computes a [0.0, 1.0] confidence score comparing a parsed playlist entry
    against a database or streaming search candidate.
    """
    q_title = normalize_title(query_title)
    c_title = normalize_title(cand_title)

    if not q_title or not c_title:
        return ScoreBreakdown(0.0, 0.0, 0.0, None, 0.0)

    q_title_tokens = set(tokenize(q_title))
    c_title_tokens = set(tokenize(c_title))

    if q_title == c_title:
        title_score = 1.0
    else:
        seq = _sequence_ratio(q_title, c_title)
        f1 = _token_f1(q_title_tokens, c_title_tokens)
        title_score = max(seq, f1)
        # Mild boost when all query title tokens appear in candidate title (e.g., subtitle suffix)
        if q_title_tokens and q_title_tokens.issubset(c_title_tokens):
            title_score = max(title_score, min(0.92, 0.78 + 0.14 * (len(q_title_tokens) / max(1, len(c_title_tokens)))))

    q_artist_full = normalize_artist(query_artist)
    q_artist_primary = extract_primary_artist(query_artist)
    c_artist_full = normalize_artist(cand_artist)
    c_artist_primary = extract_primary_artist(cand_artist)
    has_query_artist = bool(q_artist_full)

    if not has_query_artist:
        artist_score = 0.75
    else:
        candidates_artist_scores = [
            _sequence_ratio(q_artist_full, c_artist_full),
            _token_f1(set(tokenize(q_artist_full)), set(tokenize(c_artist_full))),
            _sequence_ratio(q_artist_primary, c_artist_primary),
            _token_f1(set(tokenize(q_artist_primary)), set(tokenize(c_artist_primary))),
        ]
        # Primary artist containment (e.g. Exportify has "Daft Punk, Pharrell Williams", YTMusic has "Daft Punk")
        if q_artist_primary and c_artist_full and (
            q_artist_primary in c_artist_full or c_artist_primary in q_artist_full
        ):
            candidates_artist_scores.append(0.94)

        # Fallback: on SoundCloud/YouTube uploads, artist name sometimes lives inside the track title
        raw_cand_title_norm = normalize_artist(cand_title)
        if q_artist_primary and q_artist_primary in raw_cand_title_norm:
            candidates_artist_scores.append(0.82)

        artist_score = max(candidates_artist_scores)
        q_artist_tokens = set(tokenize(q_artist_full))
        c_artist_tokens = set(tokenize(c_artist_full))
        shares_artist_token = bool(q_artist_tokens & c_artist_tokens)
        primary_contained = bool(
            q_artist_primary
            and (
                (c_artist_full and (q_artist_primary in c_artist_full or c_artist_primary in q_artist_full))
                or q_artist_primary in raw_cand_title_norm
            )
        )
        # Prevent stray character overlaps (e.g. "adele" vs "lionel richie") from inflating artist score
        if not shares_artist_token and not primary_contained and artist_score < 0.65:
            artist_score *= 0.5

    # Variant mismatch check (e.g. query is original track, candidate is karaoke/cover/slowed/remix)
    q_variants = _detect_variant_keywords(query_title)
    c_variants = _detect_variant_keywords(cand_title)
    unwanted_variants = c_variants - q_variants
    variant_penalty = 0.0
    if unwanted_variants:
        severe = unwanted_variants & {"karaoke", "cover", "tribute", "slowed", "sped up", "nightcore", "8d", "instrumental"}
        variant_penalty = 0.28 if severe else 0.14

    # Duration tolerance (±10s reward, >45s strong penalty)
    duration_delta_ms: int | None = None
    duration_adjustment = 0.0
    if query_duration_ms and query_duration_ms > 0 and cand_duration_ms and cand_duration_ms > 0:
        duration_delta_ms = abs(int(query_duration_ms) - int(cand_duration_ms))
        if duration_delta_ms <= 5_000:
            duration_adjustment = 0.08
        elif duration_delta_ms <= 10_000:
            duration_adjustment = 0.05
        elif duration_delta_ms <= 20_000:
            duration_adjustment = 0.0
        elif duration_delta_ms <= 45_000:
            duration_adjustment = -0.10
        else:
            duration_adjustment = -0.24

    if has_query_artist:
        base = 0.58 * title_score + 0.42 * artist_score
        # Hard guardrails to prevent false positives on completely unrelated artist or title
        if title_score < 0.50 or artist_score < 0.45:
            base = min(base, 0.40)
    else:
        base = title_score
        if title_score < 0.70:
            base = min(base, 0.55)

    bonus = 0.0
    if is_local_db:
        bonus += 0.03
    elif is_official_song:
        bonus += 0.02

    final_score = max(0.0, min(1.0, base + duration_adjustment + bonus - variant_penalty))
    return ScoreBreakdown(
        score=round(final_score, 4),
        title_score=round(title_score, 4),
        artist_score=round(artist_score, 4),
        duration_delta_ms=duration_delta_ms,
        variant_penalty=variant_penalty,
    )


@dataclass(slots=True)
class MatchedTrackResult:
    index: int
    track_id: UUID | None
    source_provider: str
    external_id: str
    title: str
    artist: str
    album: str | None
    duration_ms: int
    cover_url: str | None
    source_url: str | None
    score: float
    matched_via: str  # "DB" | "YOUTUBE" | "YOUTUBE_CACHE" | "SOUNDCLOUD" | "SOUNDCLOUD_CACHE"

    def to_callback_dict(self) -> dict[str, Any]:
        return {
            "index": self.index,
            "trackId": str(self.track_id) if self.track_id else None,
            "sourceProvider": self.source_provider,
            "externalId": self.external_id,
            "title": self.title,
            "artist": self.artist,
            "album": self.album,
            "durationMs": max(0, int(self.duration_ms or 0)),
            "coverUrl": self.cover_url,
            "sourceUrl": self.source_url,
        }


@dataclass(slots=True)
class TrackMatchOutcome:
    matched: MatchedTrackResult | None
    unmatched_reason: str | None = None  # "NOT_FOUND" | "LOW_CONFIDENCE" | "ERROR"


class PlaylistImportMatcher:
    """
    Matches parsed playlist entries with 3-tier priority:
    1. Existing PostgreSQL catalog (LOCAL, YOUTUBE, SOUNDCLOUD) — zero network calls
    2. YouTube Music (`ytmusicapi`, filter='songs') + Redis 24h cache + throttling + retry/backoff
    3. Optional SoundCloud fallback (`yt-dlp`) + Redis 24h cache
    """

    DB_MATCH_MIN_SCORE = 0.78

    def __init__(
        self,
        settings: Settings,
        db: Database,
        redis_cache: RedisCache,
        youtube_adapter: YouTubeAdapter,
        soundcloud_adapter: SoundCloudAdapter,
    ) -> None:
        self._settings = settings
        self._db = db
        self._redis = redis_cache
        self._youtube = youtube_adapter
        self._soundcloud = soundcloud_adapter
        self._last_youtube_call_ts = 0.0
        self._last_soundcloud_call_ts = 0.0

    async def match_track(
        self,
        entry: dict[str, Any],
        *,
        include_soundcloud_fallback: bool = False,
    ) -> TrackMatchOutcome:
        index = int(entry.get("index", 0))
        title = str(entry.get("title") or "").strip()
        artist = str(entry.get("artist") or "").strip()
        duration_ms_raw = entry.get("durationMs")
        duration_ms = int(duration_ms_raw) if isinstance(duration_ms_raw, (int, float)) and duration_ms_raw > 0 else None

        if not title:
            return TrackMatchOutcome(matched=None, unmatched_reason="NOT_FOUND")

        min_score = float(self._settings.import_match_min_score)

        # Priority 1: Existing tracks in PostgreSQL (LOCAL, YOUTUBE, SOUNDCLOUD)
        db_match = await self._match_in_database(index, title, artist, duration_ms)
        if db_match is not None:
            return TrackMatchOutcome(matched=db_match)

        # Priority 2: YouTube Music (filter="songs") + 24h Redis match cache
        yt_outcome = await self._match_on_youtube(index, title, artist, duration_ms, min_score)
        if yt_outcome.matched is not None:
            return yt_outcome

        # Priority 3: Optional SoundCloud fallback
        if include_soundcloud_fallback:
            sc_outcome = await self._match_on_soundcloud(index, title, artist, duration_ms, min_score)
            if sc_outcome.matched is not None:
                return sc_outcome
            # Prefer LOW_CONFIDENCE over NOT_FOUND if either provider had low-confidence hits
            if yt_outcome.unmatched_reason == "LOW_CONFIDENCE" or sc_outcome.unmatched_reason == "LOW_CONFIDENCE":
                return TrackMatchOutcome(matched=None, unmatched_reason="LOW_CONFIDENCE")
            return TrackMatchOutcome(matched=None, unmatched_reason=sc_outcome.unmatched_reason or "NOT_FOUND")

        return yt_outcome

    async def _match_in_database(
        self,
        index: int,
        title: str,
        artist: str,
        duration_ms: int | None,
    ) -> MatchedTrackResult | None:
        title_tokens = tokenize(normalize_title(title))
        artist_tokens = tokenize(extract_primary_artist(artist))
        if not title_tokens:
            return None

        candidates = await self._db.find_tracks_for_import_matching(
            title_tokens=title_tokens,
            artist_tokens=artist_tokens,
            raw_title=title,
            limit=25,
        )
        if not candidates:
            return None

        best_track: TrackRecord | None = None
        best_score = 0.0
        for cand in candidates:
            breakdown = score_track_candidate(
                query_title=title,
                query_artist=artist,
                query_duration_ms=duration_ms,
                cand_title=cand.title,
                cand_artist=cand.artist,
                cand_duration_ms=cand.duration_ms if cand.duration_ms > 0 else None,
                is_official_song=True,
                is_local_db=True,
            )
            if breakdown.score > best_score:
                best_score = breakdown.score
                best_track = cand

        if best_track is None or best_score < self.DB_MATCH_MIN_SCORE:
            return None

        return MatchedTrackResult(
            index=index,
            track_id=best_track.id,
            source_provider=best_track.source_provider,
            external_id=best_track.external_id,
            title=best_track.title,
            artist=best_track.artist,
            album=best_track.album,
            duration_ms=best_track.duration_ms,
            cover_url=best_track.cover_url,
            source_url=best_track.source_url,
            score=best_score,
            matched_via="DB",
        )

    async def _match_on_youtube(
        self,
        index: int,
        title: str,
        artist: str,
        duration_ms: int | None,
        min_score: float,
    ) -> TrackMatchOutcome:
        cache_key = self._match_cache_key("yt", title, artist, duration_ms)
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            return self._outcome_from_cache(index, cached, "YOUTUBE_CACHE")

        query = self._build_search_query(title, artist)
        candidates = await self._search_youtube_with_retry(query)

        best_cand, best_score = self._pick_best_search_candidate(
            title, artist, duration_ms, candidates, is_official_song=True
        )

        if best_cand is not None and best_score >= min_score:
            result = MatchedTrackResult(
                index=index,
                track_id=None,
                source_provider=best_cand.sourceProvider.value,
                external_id=best_cand.externalId,
                title=best_cand.title,
                artist=best_cand.artist,
                album=best_cand.album,
                duration_ms=best_cand.durationMs,
                cover_url=best_cand.coverUrl,
                source_url=best_cand.sourceUrl,
                score=best_score,
                matched_via="YOUTUBE",
            )
            await self._safe_cache_set(cache_key, self._serialize_cache_hit(result))
            return TrackMatchOutcome(matched=result)

        reason = "LOW_CONFIDENCE" if candidates else "NOT_FOUND"
        await self._safe_cache_set(cache_key, {"found": False, "reason": reason})
        return TrackMatchOutcome(matched=None, unmatched_reason=reason)

    async def _match_on_soundcloud(
        self,
        index: int,
        title: str,
        artist: str,
        duration_ms: int | None,
        min_score: float,
    ) -> TrackMatchOutcome:
        cache_key = self._match_cache_key("sc", title, artist, duration_ms)
        cached = await self._safe_cache_get(cache_key)
        if cached is not None:
            return self._outcome_from_cache(index, cached, "SOUNDCLOUD_CACHE")

        query = self._build_search_query(title, artist)
        await self._throttle_soundcloud()
        candidates = await self._soundcloud.search(query, limit=5)

        best_cand, best_score = self._pick_best_search_candidate(
            title, artist, duration_ms, candidates, is_official_song=False
        )

        if best_cand is not None and best_score >= min_score:
            result = MatchedTrackResult(
                index=index,
                track_id=None,
                source_provider=best_cand.sourceProvider.value,
                external_id=best_cand.externalId,
                title=best_cand.title,
                artist=best_cand.artist,
                album=best_cand.album,
                duration_ms=best_cand.durationMs,
                cover_url=best_cand.coverUrl,
                source_url=best_cand.sourceUrl,
                score=best_score,
                matched_via="SOUNDCLOUD",
            )
            await self._safe_cache_set(cache_key, self._serialize_cache_hit(result))
            return TrackMatchOutcome(matched=result)

        reason = "LOW_CONFIDENCE" if candidates else "NOT_FOUND"
        await self._safe_cache_set(cache_key, {"found": False, "reason": reason})
        return TrackMatchOutcome(matched=None, unmatched_reason=reason)

    async def _search_youtube_with_retry(self, query: str) -> list[SearchTrackResult]:
        max_attempts = max(1, int(self._settings.import_youtube_max_retries))
        last_exc: Exception | None = None

        for attempt in range(1, max_attempts + 1):
            await self._throttle_youtube()
            try:
                return await self._youtube.search_ytmusic_songs_only(query, limit=5)
            except Exception as exc:
                last_exc = exc
                is_rate_limit = "429" in str(exc) or "too many requests" in str(exc).lower()
                if attempt >= max_attempts:
                    break
                backoff = (1.5 if is_rate_limit else 0.5) * (2 ** (attempt - 1))
                logger.warning(
                    "ytmusicapi search failed (attempt %d/%d, query='%s'): %s; backing off %.2fs",
                    attempt,
                    max_attempts,
                    query,
                    exc,
                    backoff,
                )
                await asyncio.sleep(backoff)

        assert last_exc is not None
        raise last_exc

    async def _throttle_youtube(self) -> None:
        base_ms = max(0, int(self._settings.import_youtube_delay_ms))
        if base_ms <= 0:
            return
        # Small jitter around configured delay (e.g. 150-300ms for default 220ms)
        min_s = max(0.15, (base_ms - 60) / 1000.0) if base_ms >= 150 else base_ms / 1000.0
        max_s = min(0.30, (base_ms + 60) / 1000.0) if base_ms <= 300 else base_ms / 1000.0
        target_delay = random.uniform(min_s, max(min_s, max_s))

        elapsed = time.monotonic() - self._last_youtube_call_ts
        if self._last_youtube_call_ts > 0 and elapsed < target_delay:
            await asyncio.sleep(target_delay - elapsed)
        self._last_youtube_call_ts = time.monotonic()

    async def _throttle_soundcloud(self) -> None:
        base_ms = max(0, int(self._settings.import_youtube_delay_ms))
        if base_ms <= 0:
            return
        target_delay = base_ms / 1000.0
        elapsed = time.monotonic() - self._last_soundcloud_call_ts
        if self._last_soundcloud_call_ts > 0 and elapsed < target_delay:
            await asyncio.sleep(target_delay - elapsed)
        self._last_soundcloud_call_ts = time.monotonic()

    @staticmethod
    def _pick_best_search_candidate(
        query_title: str,
        query_artist: str,
        query_duration_ms: int | None,
        candidates: list[SearchTrackResult],
        *,
        is_official_song: bool,
    ) -> tuple[SearchTrackResult | None, float]:
        best_cand: SearchTrackResult | None = None
        best_score = 0.0
        for cand in candidates or []:
            breakdown = score_track_candidate(
                query_title=query_title,
                query_artist=query_artist,
                query_duration_ms=query_duration_ms,
                cand_title=cand.title,
                cand_artist=cand.artist,
                cand_duration_ms=cand.durationMs if cand.durationMs > 0 else None,
                is_official_song=is_official_song,
                is_local_db=False,
            )
            if breakdown.score > best_score:
                best_score = breakdown.score
                best_cand = cand
        return best_cand, best_score

    @staticmethod
    def _build_search_query(title: str, artist: str) -> str:
        clean_title = normalize_title(title) or title.strip()
        primary_artist = extract_primary_artist(artist)
        if primary_artist:
            return f"{primary_artist} {clean_title}".strip()
        return clean_title

    @staticmethod
    def _match_cache_key(provider_tag: str, title: str, artist: str, duration_ms: int | None) -> str:
        norm_title = normalize_title(title)
        norm_artist = normalize_artist(artist)
        dur_bucket = str(round(duration_ms / 5_000)) if duration_ms and duration_ms > 0 else "none"
        raw = f"{norm_title}|{norm_artist}|{dur_bucket}"
        digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]
        return f"sonus:import:match_cache:{provider_tag}:{digest}"

    async def _safe_cache_get(self, key: str) -> dict[str, Any] | None:
        try:
            cached = await self._redis.get_json(key)
            return cached if isinstance(cached, dict) else None
        except Exception as exc:
            logger.debug("Import match cache GET failed for %s: %s", key, exc)
            return None

    async def _safe_cache_set(self, key: str, value: dict[str, Any]) -> None:
        try:
            ttl = max(60, int(self._settings.import_match_cache_ttl_seconds))
            await self._redis.set_json(key, value, ttl)
        except Exception as exc:
            logger.debug("Import match cache SET failed for %s: %s", key, exc)

    @staticmethod
    def _serialize_cache_hit(result: MatchedTrackResult) -> dict[str, Any]:
        return {
            "found": True,
            "sourceProvider": result.source_provider,
            "externalId": result.external_id,
            "title": result.title,
            "artist": result.artist,
            "album": result.album,
            "durationMs": result.duration_ms,
            "coverUrl": result.cover_url,
            "sourceUrl": result.source_url,
            "score": result.score,
        }

    @staticmethod
    def _outcome_from_cache(
        index: int,
        cached: dict[str, Any],
        via_label: str,
    ) -> TrackMatchOutcome:
        if not cached.get("found"):
            return TrackMatchOutcome(
                matched=None,
                unmatched_reason=str(cached.get("reason") or "NOT_FOUND"),
            )
        return TrackMatchOutcome(
            matched=MatchedTrackResult(
                index=index,
                track_id=None,
                source_provider=str(cached["sourceProvider"]),
                external_id=str(cached["externalId"]),
                title=str(cached["title"]),
                artist=str(cached["artist"]),
                album=cached.get("album"),
                duration_ms=int(cached.get("durationMs") or 0),
                cover_url=cached.get("coverUrl"),
                source_url=cached.get("sourceUrl"),
                score=float(cached.get("score") or 1.0),
                matched_via=via_label,
            )
        )
