from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from uuid import UUID

import numpy as np

from app.adapters.youtube import YouTubeAdapter
from app.core.config import Settings
from app.core.db import Database, TrackRecord
from app.ml.taste import format_pgvector, l2_normalize, parse_pgvector
from app.models.schemas import (
    AutoplayRecommendationsResponse,
    AutoplayRequest,
    HomeRecommendationsResponse,
    RecommendationReason,
    RecommendedTrackDto,
    SearchTrackResult,
    SourceProvider,
)

logger = logging.getLogger(__name__)

RECENT_PLAY_PENALTY_HOURS = 48
RECENT_PLAY_PENALTY_FACTOR = 0.35
ARTIST_DIVERSITY_WINDOW = 5


@dataclass(slots=True)
class _ScoredCandidate:
    track: TrackRecord
    score: float
    reason: RecommendationReason


def normalize_artist_key(artist: str | None) -> str:
    if not artist:
        return ""
    primary = artist.split(",")[0].split("&")[0].split(" feat.")[0]
    return primary.strip().lower()


def apply_artist_window_diversity(
    candidates: list[_ScoredCandidate],
    limit: int,
    window_size: int = ARTIST_DIVERSITY_WINDOW,
) -> list[_ScoredCandidate]:
    """
    Greedy reranking enforcing at most 1 track from the same artist within any
    sliding window of `window_size` consecutive positions (default 5).
    Deduplicates by track ID. Deferred tracks are re-tried as soon as the window
    advances past their artist.
    """
    selected: list[_ScoredCandidate] = []
    seen_track_ids: set[UUID] = set()
    pool: list[_ScoredCandidate] = []

    for cand in candidates:
        if cand.track.id not in seen_track_ids:
            seen_track_ids.add(cand.track.id)
            pool.append(cand)

    while pool and len(selected) < limit:
        recent_artists = {
            normalize_artist_key(item.track.artist)
            for item in selected[-(window_size - 1) :]
            if normalize_artist_key(item.track.artist)
        } if window_size > 1 else set()

        picked_index: int | None = None
        for idx, cand in enumerate(pool):
            artist_key = normalize_artist_key(cand.track.artist)
            if not artist_key or artist_key not in recent_artists:
                picked_index = idx
                break

        if picked_index is None:
            # No remaining candidate satisfies the strict window (e.g., catalog has only 1 artist)
            break

        selected.append(pool.pop(picked_index))

    return selected


def interleave_buckets(
    vector_items: list[_ScoredCandidate],
    discovery_items: list[_ScoredCandidate],
    forgotten_items: list[_ScoredCandidate],
    limit: int,
) -> list[_ScoredCandidate]:
    """
    Interleaves the 70% vector / 20% discovery / 10% forgotten buckets proportionally
    in 10-slot cycles (7 vector, 2 discovery, 1 forgotten) before applying diversity filtering.
    """
    pattern = ("V", "V", "V", "D", "V", "V", "V", "D", "V", "F")
    queues = {
        "V": list(vector_items),
        "D": list(discovery_items),
        "F": list(forgotten_items),
    }

    merged: list[_ScoredCandidate] = []
    seen: set[UUID] = set()
    max_candidates = max(limit * 3, limit + 20)

    while len(merged) < max_candidates and any(queues.values()):
        progressed = False
        for slot in pattern:
            q = queues[slot]
            while q and q[0].track.id in seen:
                q.pop(0)
            if q:
                item = q.pop(0)
                seen.add(item.track.id)
                merged.append(item)
                progressed = True
                if len(merged) >= max_candidates:
                    break
        if not progressed:
            break

    return merged


class RecommendationService:
    """
    Hybrid recommendation engine powered by pgvector + ytmusicapi.
    Intentionally does NOT load LAION-CLAP / PyTorch so it stays lightweight inside
    the HTTP FastAPI process.
    """

    def __init__(
        self,
        settings: Settings,
        db: Database,
        youtube_adapter: YouTubeAdapter,
    ) -> None:
        self._settings = settings
        self._db = db
        self._youtube = youtube_adapter

    async def get_home_recommendations(
        self, user_id: UUID, limit: int = 30
    ) -> HomeRecommendationsResponse:
        user_taste = await self._db.get_user_taste(user_id)
        taste_vec = parse_pgvector(user_taste[0]) if user_taste is not None else None
        recent_48h = await self._db.get_recent_played_track_ids(
            user_id, hours=RECENT_PLAY_PENALTY_HOURS
        )

        if taste_vec is None:
            items = await self._build_cold_start_home(recent_48h=recent_48h, limit=limit)
            return HomeRecommendationsResponse(
                userId=user_id,
                coldStart=True,
                items=[self._to_dto(c) for c in items],
            )

        items = await self._build_personalized_home(
            user_id=user_id,
            taste_vec=taste_vec,
            recent_48h=recent_48h,
            limit=limit,
        )
        return HomeRecommendationsResponse(
            userId=user_id,
            coldStart=False,
            items=[self._to_dto(c) for c in items],
        )

    async def get_autoplay_recommendations(
        self, request: AutoplayRequest
    ) -> AutoplayRecommendationsResponse:
        seed_ids = list(dict.fromkeys(request.trackIds))
        exclude_set = set(seed_ids) | set(request.excludeTrackIds)
        recent_48h: set[UUID] = set()
        if request.userId is not None:
            recent_48h = await self._db.get_recent_played_track_ids(
                request.userId, hours=RECENT_PLAY_PENALTY_HOURS
            )

        embeddings_rows = await self._db.get_track_embeddings_by_ids(seed_ids)
        vectors: list[np.ndarray] = []
        for _tid, raw_text in embeddings_rows:
            parsed = parse_pgvector(raw_text)
            if parsed is not None:
                vectors.append(parsed)

        candidates: list[_ScoredCandidate] = []
        seen_ids: set[UUID] = set(exclude_set)

        if vectors:
            # Average 1-3 session vectors (slightly favoring the most recent track) and L2-normalize
            weights = np.linspace(1.0, 1.3, num=len(vectors), dtype=np.float32)
            weighted_sum = np.sum(
                [vec * w for vec, w in zip(vectors, weights, strict=True)],
                axis=0,
            )
            session_vec = l2_normalize(weighted_sum)
            if session_vec is not None:
                similar = await self._db.find_similar_tracks_by_vector(
                    embedding_literal=format_pgvector(session_vec),
                    limit=max(request.limit * 4, 40),
                    exclude_ids=list(exclude_set),
                )
                for track, sim in similar:
                    if track.id in seen_ids:
                        continue
                    seen_ids.add(track.id)
                    score = sim * (RECENT_PLAY_PENALTY_FACTOR if track.id in recent_48h else 1.0)
                    candidates.append(
                        _ScoredCandidate(
                            track=track,
                            score=round(score, 4),
                            reason=RecommendationReason.SESSION_AUTOPLAY,
                        )
                    )
                candidates.sort(key=lambda c: c.score, reverse=True)

        # Fallback / supplement with ytmusicapi related tracks if session seeds lack embeddings or catalog is small
        if len(candidates) < request.limit:
            seed_tracks = await self._db.get_tracks_by_ids(seed_ids)
            if seed_tracks:
                discovered = await self._discover_and_upsert(
                    seeds=[
                        (t.source_provider, t.external_id, t.artist, t.title)
                        for t in seed_tracks
                    ],
                    limit=max(request.limit * 2, 12),
                )
                for idx, track in enumerate(discovered):
                    if track.id in seen_ids:
                        continue
                    seen_ids.add(track.id)
                    base_score = max(0.45, 0.80 - idx * 0.02)
                    score = base_score * (
                        RECENT_PLAY_PENALTY_FACTOR if track.id in recent_48h else 1.0
                    )
                    candidates.append(
                        _ScoredCandidate(
                            track=track,
                            score=round(score, 4),
                            reason=RecommendationReason.YTMUSIC_DISCOVERY,
                        )
                    )

        # Final catalog fallback if still short
        if len(candidates) < request.limit:
            fallback_tracks = await self._db.get_cold_start_popular_tracks(
                limit=request.limit * 2,
                exclude_ids=list(seen_ids),
            )
            for track in fallback_tracks:
                if track.id in seen_ids:
                    continue
                seen_ids.add(track.id)
                score = 0.35 * (RECENT_PLAY_PENALTY_FACTOR if track.id in recent_48h else 1.0)
                candidates.append(
                    _ScoredCandidate(
                        track=track,
                        score=round(score, 4),
                        reason=RecommendationReason.FALLBACK_CATALOG,
                    )
                )

        selected = apply_artist_window_diversity(
            candidates,
            limit=request.limit,
            window_size=ARTIST_DIVERSITY_WINDOW,
        )
        return AutoplayRecommendationsResponse(
            seedTrackIds=seed_ids,
            items=[self._to_dto(c) for c in selected],
        )

    async def _build_personalized_home(
        self,
        user_id: UUID,
        taste_vec: np.ndarray,
        recent_48h: set[UUID],
        limit: int,
    ) -> list[_ScoredCandidate]:
        target_vector = max(1, round(limit * 0.70))
        target_discovery = max(0, round(limit * 0.20))
        target_forgotten = max(0, limit - target_vector - target_discovery)

        taste_literal = format_pgvector(taste_vec)

        # Fetch pgvector candidates, recent likes (for ytmusicapi), and forgotten favorites concurrently
        similar_task = self._db.find_similar_tracks_by_vector(
            embedding_literal=taste_literal,
            limit=max(target_vector * 3, 45),
        )
        recent_likes_task = self._db.get_recent_liked_tracks(user_id, limit=4)
        forgotten_task = self._db.get_forgotten_liked_tracks(
            user_id, not_played_days=14, limit=max(target_forgotten * 3, 12)
        )

        similar_rows, recent_likes, forgotten_tracks = await asyncio.gather(
            similar_task, recent_likes_task, forgotten_task
        )

        # 1) 70% Vector similarity bucket (penalize tracks played in the last 48h)
        vector_candidates: list[_ScoredCandidate] = []
        for track, sim in similar_rows:
            penalized = sim * (RECENT_PLAY_PENALTY_FACTOR if track.id in recent_48h else 1.0)
            vector_candidates.append(
                _ScoredCandidate(
                    track=track,
                    score=round(penalized, 4),
                    reason=RecommendationReason.VECTOR_SIMILARITY,
                )
            )
        vector_candidates.sort(key=lambda c: c.score, reverse=True)

        # 2) 20% ytmusicapi discovery seeded from recent likes (or top vector match if user has no likes)
        discovery_seeds: list[tuple[str, str, str, str]] = [
            (t.source_provider, t.external_id, t.artist, t.title) for t in recent_likes[:3]
        ]
        if not discovery_seeds and vector_candidates:
            top_vec = vector_candidates[:2]
            discovery_seeds = [
                (c.track.source_provider, c.track.external_id, c.track.artist, c.track.title)
                for c in top_vec
            ]

        discovery_candidates: list[_ScoredCandidate] = []
        if target_discovery > 0 and discovery_seeds:
            discovered_tracks = await self._discover_and_upsert(
                seeds=discovery_seeds,
                limit=max(target_discovery * 2, 8),
            )
            for idx, track in enumerate(discovered_tracks):
                base_score = max(0.50, 0.85 - idx * 0.025)
                penalized = base_score * (
                    RECENT_PLAY_PENALTY_FACTOR if track.id in recent_48h else 1.0
                )
                discovery_candidates.append(
                    _ScoredCandidate(
                        track=track,
                        score=round(penalized, 4),
                        reason=RecommendationReason.YTMUSIC_DISCOVERY,
                    )
                )
            discovery_candidates.sort(key=lambda c: c.score, reverse=True)

        # 3) 10% Forgotten favorites bucket (never penalize already-filtered forgotten likes, unless in 48h)
        forgotten_candidates: list[_ScoredCandidate] = []
        for idx, track in enumerate(forgotten_tracks):
            base_score = max(0.55, 0.88 - idx * 0.02)
            penalized = base_score * (
                RECENT_PLAY_PENALTY_FACTOR if track.id in recent_48h else 1.0
            )
            forgotten_candidates.append(
                _ScoredCandidate(
                    track=track,
                    score=round(penalized, 4),
                    reason=RecommendationReason.FORGOTTEN_FAVORITE,
                )
            )
        forgotten_candidates.sort(key=lambda c: c.score, reverse=True)

        merged = interleave_buckets(
            vector_items=vector_candidates,
            discovery_items=discovery_candidates,
            forgotten_items=forgotten_candidates,
            limit=limit,
        )

        selected = apply_artist_window_diversity(
            merged,
            limit=limit,
            window_size=ARTIST_DIVERSITY_WINDOW,
        )

        # If catalog with embeddings is small, top up with popular/catalog tracks
        if len(selected) < limit:
            used_ids = [c.track.id for c in selected]
            extras = await self._db.get_cold_start_popular_tracks(
                limit=(limit - len(selected)) * 2,
                exclude_ids=used_ids,
            )
            extra_candidates = [
                _ScoredCandidate(
                    track=t,
                    score=round(
                        0.40 * (RECENT_PLAY_PENALTY_FACTOR if t.id in recent_48h else 1.0), 4
                    ),
                    reason=RecommendationReason.FALLBACK_CATALOG,
                )
                for t in extras
            ]
            selected = apply_artist_window_diversity(
                selected + extra_candidates,
                limit=limit,
                window_size=ARTIST_DIVERSITY_WINDOW,
            )

        return selected

    async def _build_cold_start_home(
        self, recent_48h: set[UUID], limit: int
    ) -> list[_ScoredCandidate]:
        db_target = max(1, round(limit * 0.70))
        yt_target = max(1, limit - db_target)

        db_tracks_task = self._db.get_cold_start_popular_tracks(limit=max(db_target * 2, 25))
        yt_tracks_task = self._discover_cold_start_and_upsert(limit=max(yt_target * 2, 12))

        db_tracks, yt_tracks = await asyncio.gather(db_tracks_task, yt_tracks_task)

        db_candidates = [
            _ScoredCandidate(
                track=t,
                score=round(
                    max(0.50, 0.90 - idx * 0.015)
                    * (RECENT_PLAY_PENALTY_FACTOR if t.id in recent_48h else 1.0),
                    4,
                ),
                reason=RecommendationReason.COLD_START_POPULAR,
            )
            for idx, t in enumerate(db_tracks)
        ]
        yt_candidates = [
            _ScoredCandidate(
                track=t,
                score=round(
                    max(0.45, 0.82 - idx * 0.02)
                    * (RECENT_PLAY_PENALTY_FACTOR if t.id in recent_48h else 1.0),
                    4,
                ),
                reason=RecommendationReason.COLD_START_DISCOVERY,
            )
            for idx, t in enumerate(yt_tracks)
        ]

        merged = interleave_buckets(
            vector_items=db_candidates,
            discovery_items=yt_candidates,
            forgotten_items=[],
            limit=limit,
        )
        return apply_artist_window_diversity(
            merged,
            limit=limit,
            window_size=ARTIST_DIVERSITY_WINDOW,
        )

    async def _discover_and_upsert(
        self,
        seeds: list[tuple[str, str, str, str]],
        limit: int,
    ) -> list[TrackRecord]:
        try:
            raw_results = await asyncio.wait_for(
                self._youtube.discover_related(seeds=seeds, limit=limit),
                timeout=self._settings.recommendation_discovery_timeout_seconds,
            )
        except Exception as exc:
            logger.warning("ytmusicapi related discovery timed out or failed: %s", exc)
            return []
        return await self._upsert_results(raw_results)

    async def _discover_cold_start_and_upsert(self, limit: int) -> list[TrackRecord]:
        try:
            raw_results = await asyncio.wait_for(
                self._youtube.discover_cold_start(limit=limit),
                timeout=self._settings.recommendation_discovery_timeout_seconds,
            )
        except Exception as exc:
            logger.warning("ytmusicapi cold-start discovery timed out or failed: %s", exc)
            return []
        return await self._upsert_results(raw_results)

    async def _upsert_results(self, items: list[SearchTrackResult]) -> list[TrackRecord]:
        persisted: list[TrackRecord] = []
        for item in items:
            try:
                record = await self._db.upsert_discovered_track(
                    source_provider=item.sourceProvider.value,
                    external_id=item.externalId,
                    title=item.title,
                    artist=item.artist,
                    album=item.album,
                    duration_ms=item.durationMs,
                    cover_url=item.coverUrl,
                    source_url=item.sourceUrl,
                )
                persisted.append(record)
            except Exception as exc:
                logger.warning(
                    "Failed to upsert discovered track %s:%s: %s",
                    item.sourceProvider,
                    item.externalId,
                    exc,
                )
        return persisted

    @staticmethod
    def _to_dto(cand: _ScoredCandidate) -> RecommendedTrackDto:
        t = cand.track
        return RecommendedTrackDto(
            trackId=t.id,
            sourceProvider=SourceProvider(t.source_provider),
            externalId=t.external_id,
            title=t.title,
            artist=t.artist,
            album=t.album,
            durationMs=t.duration_ms,
            coverUrl=t.cover_url,
            sourceUrl=t.source_url,
            cached=t.is_cached,
            score=cand.score,
            reason=cand.reason,
        )
