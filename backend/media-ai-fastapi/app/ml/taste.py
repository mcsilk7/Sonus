from __future__ import annotations

import numpy as np

from app.ml.audio_analyzer import EMBEDDING_DIM

# Interaction weights specified for Sonus v1.1 taste profile updates
WEIGHT_LIKE = 2.0
WEIGHT_COMPLETED = 1.0
WEIGHT_PARTIAL = 0.3
WEIGHT_SKIPPED = -0.5

# Cap effective history weight so long-time listeners' taste vectors stay responsive
MAX_EFFECTIVE_WEIGHT = 25.0


def weight_for_play_event(completed: bool, skipped: bool) -> float:
    if skipped:
        return WEIGHT_SKIPPED
    if completed:
        return WEIGHT_COMPLETED
    return WEIGHT_PARTIAL


def l2_normalize(vec: np.ndarray) -> np.ndarray | None:
    arr = np.asarray(vec, dtype=np.float32)
    norm = float(np.linalg.norm(arr))
    if not np.isfinite(norm) or norm < 1e-8:
        return None
    return (arr / norm).astype(np.float32)


def update_taste_vector(
    current_taste: np.ndarray | None,
    current_weight_sum: float,
    track_embedding: np.ndarray,
    interaction_weight: float,
) -> tuple[np.ndarray | None, float]:
    """
    Updates a user's L2-normalized taste vector via a weighted moving average.
    - Positive weights (+2.0 like, +1.0 completed, +0.3 partial) pull taste toward the track.
    - Negative weights (-0.5 skipped) gently push taste away from the track.
    - Cold start with a negative event leaves taste as None.
    """
    track_norm = l2_normalize(track_embedding)
    if track_norm is None:
        return current_taste, current_weight_sum

    if current_taste is None:
        if interaction_weight <= 0.0:
            return None, 0.0
        return track_norm, float(min(interaction_weight, MAX_EFFECTIVE_WEIGHT))

    taste_norm = l2_normalize(current_taste)
    if taste_norm is None:
        if interaction_weight <= 0.0:
            return None, 0.0
        return track_norm, float(min(interaction_weight, MAX_EFFECTIVE_WEIGHT))

    effective_prior = float(np.clip(current_weight_sum, 1.0, MAX_EFFECTIVE_WEIGHT))
    combined = taste_norm * effective_prior + track_norm * float(interaction_weight)
    updated = l2_normalize(combined)
    if updated is None:
        return taste_norm, effective_prior

    next_weight = float(np.clip(effective_prior + abs(interaction_weight), 1.0, MAX_EFFECTIVE_WEIGHT))
    return updated, next_weight


def format_pgvector(vec: np.ndarray) -> str:
    arr = np.asarray(vec, dtype=np.float32)
    if arr.shape != (EMBEDDING_DIM,):
        raise ValueError(f"Expected vector of shape ({EMBEDDING_DIM},), got {arr.shape}")
    return "[" + ",".join(f"{float(x):.7f}" for x in arr) + "]"


def parse_pgvector(raw: str | list[float] | np.ndarray | None) -> np.ndarray | None:
    if raw is None:
        return None
    if isinstance(raw, np.ndarray):
        arr = raw.astype(np.float32)
    elif isinstance(raw, list):
        arr = np.asarray(raw, dtype=np.float32)
    else:
        cleaned = str(raw).strip()
        if cleaned.startswith("[") and cleaned.endswith("]"):
            cleaned = cleaned[1:-1]
        if not cleaned:
            return None
        arr = np.fromstring(cleaned, sep=",", dtype=np.float32)

    if arr.shape != (EMBEDDING_DIM,):
        return None
    return arr
