-- =============================================================================
-- Sonus v1.4 — Saved Albums in User Library
-- Managed exclusively by Flyway (spring.jpa.hibernate.ddl-auto: validate)
-- =============================================================================

CREATE TABLE saved_albums (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    browse_id        VARCHAR(128) NOT NULL,
    title            VARCHAR(255) NOT NULL,
    artist           VARCHAR(255) NOT NULL,
    artist_browse_id VARCHAR(128),
    release_year     VARCHAR(32),
    cover_url        TEXT,
    track_count      INTEGER NOT NULL DEFAULT 0,
    saved_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_saved_albums_user_browse_id UNIQUE (user_id, browse_id),
    CONSTRAINT chk_saved_albums_track_count_non_negative CHECK (track_count >= 0)
);

CREATE INDEX idx_saved_albums_user_saved_at ON saved_albums (user_id, saved_at DESC);
