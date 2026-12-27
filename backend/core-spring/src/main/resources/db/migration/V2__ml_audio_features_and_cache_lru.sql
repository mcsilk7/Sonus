-- =============================================================================
-- Sonus v1.1 - ML Audio Features, Taste Weighting, and LRU Cache Metadata
-- Managed exclusively by Flyway.
-- Note: These columns are intentionally omitted from Spring Boot JPA entities
--       and are managed exclusively by the FastAPI Media & AI Engine / Worker.
-- =============================================================================

ALTER TABLE tracks
    ADD COLUMN IF NOT EXISTS bpm REAL,
    ADD COLUMN IF NOT EXISTS energy REAL,
    ADD COLUMN IF NOT EXISTS last_accessed_at TIMESTAMPTZ;

ALTER TABLE tracks
    ADD CONSTRAINT chk_tracks_bpm_positive
        CHECK (bpm IS NULL OR bpm > 0),
    ADD CONSTRAINT chk_tracks_energy_range
        CHECK (energy IS NULL OR (energy >= 0.0 AND energy <= 1.0));

-- Backfill last_accessed_at for already cached remote tracks
UPDATE tracks
SET last_accessed_at = updated_at
WHERE is_cached = TRUE
  AND last_accessed_at IS NULL;

-- Partial index accelerating LRU cache eviction (strictly excludes LOCAL tracks)
CREATE INDEX IF NOT EXISTS idx_tracks_lru_eviction
    ON tracks (last_accessed_at ASC NULLS FIRST)
    WHERE is_cached = TRUE AND source_provider <> 'LOCAL';

-- Index for finding cached/local tracks pending ML audio analysis
CREATE INDEX IF NOT EXISTS idx_tracks_missing_embedding
    ON tracks (created_at ASC)
    WHERE audio_embedding IS NULL AND (source_provider = 'LOCAL' OR is_cached = TRUE);

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS taste_weight_sum DOUBLE PRECISION NOT NULL DEFAULT 0.0;
