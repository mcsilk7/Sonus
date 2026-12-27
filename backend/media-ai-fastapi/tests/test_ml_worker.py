from __future__ import annotations

from unittest.mock import AsyncMock
from uuid import uuid4

import numpy as np
import pytest

from app.core.config import Settings
from app.core.db import UserInteractionRecord
from app.ml.audio_analyzer import CLAP_SAMPLE_RATE, EMBEDDING_DIM, estimate_bpm, estimate_energy
from app.ml.pipeline import MediaMLPipeline
from app.ml.taste import (
    WEIGHT_COMPLETED,
    WEIGHT_LIKE,
    WEIGHT_PARTIAL,
    WEIGHT_SKIPPED,
    format_pgvector,
    parse_pgvector,
    update_taste_vector,
    weight_for_play_event,
)


def _unit_vec(index: int) -> np.ndarray:
    vec = np.zeros(EMBEDDING_DIM, dtype=np.float32)
    vec[index] = 1.0
    return vec


def test_play_event_weights() -> None:
    assert weight_for_play_event(completed=True, skipped=False) == WEIGHT_COMPLETED == 1.0
    assert weight_for_play_event(completed=False, skipped=False) == WEIGHT_PARTIAL == 0.3
    assert weight_for_play_event(completed=False, skipped=True) == WEIGHT_SKIPPED == -0.5
    assert WEIGHT_LIKE == 2.0


def test_taste_vector_cold_start_and_weighted_updates() -> None:
    v0 = _unit_vec(0)
    v1 = _unit_vec(1)

    # First interaction being a skip should not initialize a bogus taste vector
    taste, w = update_taste_vector(None, 0.0, v0, WEIGHT_SKIPPED)
    assert taste is None
    assert w == 0.0

    # First positive interaction sets normalized taste to track vector
    taste, w = update_taste_vector(None, 0.0, v0, WEIGHT_COMPLETED)
    assert taste is not None
    assert np.isclose(np.linalg.norm(taste), 1.0, atol=1e-5)
    assert np.isclose(taste[0], 1.0, atol=1e-5)

    # Like (+2.0) pulls stronger toward v1 than a completed play (+1.0)
    taste_after_like, _ = update_taste_vector(taste, w, v1, WEIGHT_LIKE)
    taste_after_play, _ = update_taste_vector(taste, w, v1, WEIGHT_COMPLETED)
    assert taste_after_like is not None and taste_after_play is not None
    assert np.isclose(np.linalg.norm(taste_after_like), 1.0, atol=1e-5)
    assert taste_after_like[1] > taste_after_play[1]

    # Skip (-0.5) pushes taste away from v1
    taste_after_skip, _ = update_taste_vector(taste_after_like, 3.0, v1, WEIGHT_SKIPPED)
    assert taste_after_skip is not None
    assert np.isclose(np.linalg.norm(taste_after_skip), 1.0, atol=1e-5)
    assert taste_after_skip[1] < taste_after_like[1]


def test_pgvector_roundtrip() -> None:
    vec = np.linspace(-1.0, 1.0, EMBEDDING_DIM, dtype=np.float32)
    literal = format_pgvector(vec)
    assert literal.startswith("[") and literal.endswith("]")
    parsed = parse_pgvector(literal)
    assert parsed is not None
    assert parsed.shape == (EMBEDDING_DIM,)
    assert np.allclose(vec, parsed, atol=1e-5)


def test_estimate_energy_and_bpm_on_synthetic_pulse() -> None:
    duration_sec = 10.0
    n_samples = int(CLAP_SAMPLE_RATE * duration_sec)
    t = np.arange(n_samples, dtype=np.float32) / CLAP_SAMPLE_RATE

    # Synthesize a crisp 120 BPM (2 beats/sec) percussive pulse train
    waveform = np.zeros(n_samples, dtype=np.float32)
    beat_interval = int(CLAP_SAMPLE_RATE * 0.5)  # 120 BPM
    pulse_len = int(CLAP_SAMPLE_RATE * 0.04)
    pulse = np.sin(2.0 * np.pi * 220.0 * t[:pulse_len]) * np.exp(-np.linspace(0, 6, pulse_len))
    for start in range(0, n_samples - pulse_len, beat_interval):
        waveform[start : start + pulse_len] += 0.6 * pulse.astype(np.float32)

    energy = estimate_energy(waveform, CLAP_SAMPLE_RATE)
    bpm = estimate_bpm(waveform, CLAP_SAMPLE_RATE)
    assert 0.0 < energy <= 1.0
    assert 115.0 <= bpm <= 125.0


@pytest.mark.asyncio
async def test_pipeline_backfill_user_tastes_combines_likes_and_history() -> None:
    uid = uuid4()
    v0 = _unit_vec(0)
    v1 = _unit_vec(1)

    db_mock = AsyncMock()
    db_mock.list_users_for_taste_backfill.return_value = [uid]
    db_mock.get_user_interactions_with_embeddings.return_value = [
        UserInteractionRecord(
            track_id=uuid4(),
            audio_embedding_text=format_pgvector(v0),
            kind="PLAY",
            completed=True,
            skipped=False,
        ),
        UserInteractionRecord(
            track_id=uuid4(),
            audio_embedding_text=format_pgvector(v1),
            kind="LIKE",
            completed=False,
            skipped=False,
        ),
    ]

    pipeline = MediaMLPipeline(
        settings=Settings(),
        db=db_mock,
        redis_cache=AsyncMock(),
        storage=AsyncMock(),
    )

    total, updated = await pipeline.backfill_user_tastes()
    assert total == 1
    assert updated == 1
    db_mock.save_user_taste.assert_awaited_once()
    saved_literal = db_mock.save_user_taste.call_args.kwargs["embedding_literal"]
    saved_vec = parse_pgvector(saved_literal)
    assert saved_vec is not None
    assert np.isclose(np.linalg.norm(saved_vec), 1.0, atol=1e-5)
    # Like (+2.0) on v1 outweighs single completed play (+1.0) on v0
    assert saved_vec[1] > saved_vec[0]
