-- =============================================================================
-- Sonus v1.4 — Saved Artists in User Library
-- Managed exclusively by Flyway (spring.jpa.hibernate.ddl-auto: validate)
-- =============================================================================

CREATE TABLE saved_artists (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    browse_id     VARCHAR(128) NOT NULL,
    name          VARCHAR(255) NOT NULL,
    subscribers   VARCHAR(128),
    thumbnail_url TEXT,
    saved_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_saved_artists_user_browse_id UNIQUE (user_id, browse_id)
);

CREATE INDEX idx_saved_artists_user_saved_at ON saved_artists (user_id, saved_at DESC);
