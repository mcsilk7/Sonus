from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from pathlib import Path
from uuid import UUID

import numpy as np

from app.core.config import Settings
from app.core.db import Database, TrackRecord
from app.core.redis_client import RedisCache
from app.ml.audio_analyzer import AudioAnalysisError, ClapAudioAnalyzer
from app.ml.taste import (
    WEIGHT_LIKE,
    format_pgvector,
    parse_pgvector,
    update_taste_vector,
    weight_for_play_event,
)
from app.services.storage import StorageService

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class BackfillStats:
    tracks_total: int = 0
    tracks_analyzed: int = 0
    tracks_failed: int = 0
    users_total: int = 0
    users_updated: int = 0


class MediaMLPipeline:
    """
    Coordinates audio feature extraction (LAION-CLAP 512-dim + BPM + energy) and
    user taste_embedding updates for both the live Redis Streams worker and CLI backfill.
    """

    def __init__(
        self,
        settings: Settings,
        db: Database,
        redis_cache: RedisCache,
        storage: StorageService,
        analyzer: ClapAudioAnalyzer | None = None,
    ) -> None:
        self._settings = settings
        self._db = db
        self._redis = redis_cache
        self._storage = storage
        self._analyzer = analyzer or ClapAudioAnalyzer.get_instance(
            model_id=settings.clap_model_id,
            device_preference=settings.ml_device,
        )

    async def ensure_track_embedding(
        self, track_id: UUID, force: bool = False
    ) -> np.ndarray | None:
        if not force:
            existing_text = await self._db.get_track_embedding_text(track_id)
            existing_vec = parse_pgvector(existing_text)
            if existing_vec is not None:
                return existing_vec

        track = await self._db.get_track_by_id(track_id)
        if track is None:
            logger.warning("Cannot analyze missing track %s", track_id)
            return None

        return await self.analyze_and_store_track(track, force=force)

    async def analyze_and_store_track(
        self, track: TrackRecord, force: bool = False
    ) -> np.ndarray | None:
        if not track.storage_key or (track.source_provider != "LOCAL" and not track.is_cached):
            logger.info(
                "Track %s (%s:%s) is not yet cached in object storage; skipping audio analysis for now",
                track.id,
                track.source_provider,
                track.external_id,
            )
            return None

        lock_acquired = await self._redis.acquire_ml_lock(
            track.id, self._settings.ml_analysis_lock_ttl_seconds
        )
        if not lock_acquired:
            logger.debug("ML analysis already in progress for track %s", track.id)
            existing_text = await self._db.get_track_embedding_text(track.id)
            return parse_pgvector(existing_text)

        ext = Path(track.storage_key).suffix or ".audio"
        temp_path = self._settings.cache_path / f"ml-{track.id}{ext}"

        try:
            if not force:
                existing_text = await self._db.get_track_embedding_text(track.id)
                existing_vec = parse_pgvector(existing_text)
                if existing_vec is not None:
                    return existing_vec

            await self._storage.download_file(track.storage_key, temp_path)
            result = await asyncio.to_thread(self._analyzer.analyze_file, temp_path)
            vec_literal = format_pgvector(result.embedding)

            await self._db.save_track_audio_features(
                track_id=track.id,
                embedding_literal=vec_literal,
                bpm=result.bpm,
                energy=result.energy,
            )
            logger.info(
                "Analyzed track %s (%s - %s): bpm=%.1f energy=%.3f",
                track.id,
                track.artist,
                track.title,
                result.bpm,
                result.energy,
            )
            return result.embedding
        except AudioAnalysisError as exc:
            logger.error("Audio analysis failed for track %s: %s", track.id, exc)
            return None
        except Exception as exc:
            logger.exception("Unexpected error analyzing track %s: %s", track.id, exc)
            return None
        finally:
            self._safe_unlink(temp_path)
            try:
                await self._redis.release_ml_lock(track.id)
            except Exception as exc:
                logger.warning("Failed to release ML lock for track %s: %s", track.id, exc)

    async def apply_taste_interaction(
        self,
        user_id: UUID,
        track_embedding: np.ndarray,
        weight: float,
    ) -> bool:
        user_state = await self._db.get_user_taste(user_id)
        if user_state is None:
            logger.warning("Cannot update taste for missing user %s", user_id)
            return False

        raw_taste, current_weight = user_state
        current_vec = parse_pgvector(raw_taste)
        next_vec, next_weight = update_taste_vector(
            current_taste=current_vec,
            current_weight_sum=current_weight,
            track_embedding=track_embedding,
            interaction_weight=weight,
        )
        if next_vec is None:
            return False

        await self._db.save_user_taste(
            user_id=user_id,
            embedding_literal=format_pgvector(next_vec),
            taste_weight_sum=next_weight,
        )
        return True

    async def handle_track_played(
        self,
        user_id: UUID,
        track_id: UUID,
        completed: bool,
        skipped: bool,
    ) -> None:
        await self._db.touch_track_accessed(track_id)

        embedding = await self.ensure_track_embedding(track_id)
        if embedding is None:
            logger.info(
                "TRACK_PLAYED user=%s track=%s deferred (embedding unavailable until cached)",
                user_id,
                track_id,
            )
            return

        weight = weight_for_play_event(completed=completed, skipped=skipped)
        updated = await self.apply_taste_interaction(user_id, embedding, weight)
        logger.info(
            "Processed TRACK_PLAYED user=%s track=%s completed=%s skipped=%s weight=%+.1f taste_updated=%s",
            user_id,
            track_id,
            completed,
            skipped,
            weight,
            updated,
        )

    async def handle_track_liked(self, user_id: UUID, track_id: UUID) -> None:
        embedding = await self.ensure_track_embedding(track_id)
        if embedding is None:
            logger.info(
                "TRACK_LIKED user=%s track=%s deferred (embedding unavailable until cached)",
                user_id,
                track_id,
            )
            return

        updated = await self.apply_taste_interaction(user_id, embedding, WEIGHT_LIKE)
        logger.info(
            "Processed TRACK_LIKED user=%s track=%s weight=%+.1f taste_updated=%s",
            user_id,
            track_id,
            WEIGHT_LIKE,
            updated,
        )

    async def handle_track_cached(self, track_id: UUID) -> None:
        embedding = await self.ensure_track_embedding(track_id)
        if embedding is None:
            return

        # Retroactively apply any recent plays/likes that occurred while R2 upload was finishing
        recent = await self._db.get_recent_track_interactions(track_id, within_minutes=10)
        for interaction in recent:
            weight = (
                WEIGHT_LIKE
                if interaction.kind == "LIKE"
                else weight_for_play_event(
                    completed=interaction.completed,
                    skipped=interaction.skipped,
                )
            )
            await self.apply_taste_interaction(interaction.user_id, embedding, weight)

        if recent:
            logger.info(
                "Applied %d recent interaction(s) to user taste after caching track %s",
                len(recent),
                track_id,
            )

    # -------------------------------------------------------------------------
    # Batch Backfill (LOCAL / cached tracks & existing user likes/history)
    # -------------------------------------------------------------------------

    async def backfill_tracks(
        self,
        provider_filter: str = "ALL",
        limit: int | None = None,
        force: bool = False,
    ) -> tuple[int, int, int]:
        tracks = await self._db.list_tracks_for_backfill(
            provider_filter=provider_filter,
            limit=limit,
            force=force,
        )
        total = len(tracks)
        analyzed = 0
        failed = 0
        logger.info(
            "Starting track embedding backfill: %d candidate track(s) (provider=%s, force=%s)",
            total,
            provider_filter,
            force,
        )

        for idx, track in enumerate(tracks, start=1):
            logger.info(
                "[%d/%d] Analyzing %s (%s): %s - %s",
                idx,
                total,
                track.id,
                track.source_provider,
                track.artist,
                track.title,
            )
            vec = await self.analyze_and_store_track(track, force=force)
            if vec is not None:
                analyzed += 1
            else:
                failed += 1

        return total, analyzed, failed

    async def backfill_user_tastes(self, user_id: UUID | None = None) -> tuple[int, int]:
        user_ids = await self._db.list_users_for_taste_backfill(user_id=user_id)
        total = len(user_ids)
        updated = 0
        logger.info("Starting user taste backfill for %d user(s)", total)

        for uid in user_ids:
            interactions = await self._db.get_user_interactions_with_embeddings(uid)
            taste_vec: np.ndarray | None = None
            weight_sum = 0.0

            for item in interactions:
                track_vec = parse_pgvector(item.audio_embedding_text)
                if track_vec is None:
                    continue
                weight = (
                    WEIGHT_LIKE
                    if item.kind == "LIKE"
                    else weight_for_play_event(
                        completed=item.completed,
                        skipped=item.skipped,
                    )
                )
                taste_vec, weight_sum = update_taste_vector(
                    current_taste=taste_vec,
                    current_weight_sum=weight_sum,
                    track_embedding=track_vec,
                    interaction_weight=weight,
                )

            if taste_vec is not None:
                await self._db.save_user_taste(
                    user_id=uid,
                    embedding_literal=format_pgvector(taste_vec),
                    taste_weight_sum=weight_sum,
                )
                updated += 1
                logger.info(
                    "Recomputed taste_embedding for user %s from %d interaction(s) (weight_sum=%.2f)",
                    uid,
                    len(interactions),
                    weight_sum,
                )
            else:
                logger.info(
                    "User %s has no positive interactions with embedded tracks yet; taste unchanged",
                    uid,
                )

        return total, updated

    @staticmethod
    def _safe_unlink(path: Path) -> None:
        try:
            if path.exists():
                path.unlink()
        except OSError:
            pass
