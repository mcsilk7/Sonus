-- =============================================================================
-- Sonus MVP 1.0 - Initial Database Schema
-- Managed exclusively by Flyway.
-- Note: pgvector columns (taste_embedding, audio_embedding) are intentionally
--       omitted from Spring JPA entities and managed exclusively by FastAPI.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

-- -----------------------------------------------------------------------------
-- 1. Users
-- -----------------------------------------------------------------------------
CREATE TABLE users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           VARCHAR(255) NOT NULL UNIQUE,
    username        VARCHAR(64)  NOT NULL UNIQUE,
    password_hash   VARCHAR(255) NOT NULL,
    taste_embedding vector(512),
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_taste_embedding_hnsw
    ON users USING hnsw (taste_embedding vector_cosine_ops);

-- -----------------------------------------------------------------------------
-- 2. Tracks (unified across YOUTUBE, SOUNDCLOUD, LOCAL)
-- -----------------------------------------------------------------------------
CREATE TABLE tracks (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_provider VARCHAR(32)  NOT NULL,
    external_id     VARCHAR(512) NOT NULL,
    title           VARCHAR(512) NOT NULL,
    artist          VARCHAR(512) NOT NULL,
    album           VARCHAR(512),
    duration_ms     INTEGER      NOT NULL DEFAULT 0,
    cover_url       TEXT,
    source_url      TEXT,
    storage_key     VARCHAR(512),
    mime_type       VARCHAR(128),
    file_size_bytes BIGINT,
    is_cached       BOOLEAN      NOT NULL DEFAULT FALSE,
    audio_embedding vector(512),
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_tracks_source_provider
        CHECK (source_provider IN ('YOUTUBE', 'SOUNDCLOUD', 'LOCAL')),
    CONSTRAINT chk_tracks_duration_non_negative
        CHECK (duration_ms >= 0),
    CONSTRAINT chk_tracks_file_size_non_negative
        CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0),
    CONSTRAINT uq_tracks_provider_external_id
        UNIQUE (source_provider, external_id)
);

CREATE INDEX idx_tracks_title_lower ON tracks (LOWER(title));
CREATE INDEX idx_tracks_artist_lower ON tracks (LOWER(artist));
CREATE INDEX idx_tracks_is_cached ON tracks (is_cached);
CREATE INDEX idx_tracks_audio_embedding_hnsw
    ON tracks USING hnsw (audio_embedding vector_cosine_ops);

-- -----------------------------------------------------------------------------
-- 3. Playlists
-- -----------------------------------------------------------------------------
CREATE TABLE playlists (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        VARCHAR(255) NOT NULL,
    description TEXT,
    cover_url   TEXT,
    is_public   BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_playlists_user_id ON playlists (user_id);

-- -----------------------------------------------------------------------------
-- 4. Playlist Tracks (ordered junction table)
-- -----------------------------------------------------------------------------
CREATE TABLE playlist_tracks (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    playlist_id UUID        NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id    UUID        NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    position    INTEGER     NOT NULL,
    added_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_playlist_tracks_position_non_negative
        CHECK (position >= 0),
    CONSTRAINT uq_playlist_tracks_playlist_track
        UNIQUE (playlist_id, track_id)
);

CREATE INDEX idx_playlist_tracks_playlist_pos
    ON playlist_tracks (playlist_id, position);

-- -----------------------------------------------------------------------------
-- 5. Liked Tracks
-- -----------------------------------------------------------------------------
CREATE TABLE liked_tracks (
    user_id  UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id UUID        NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    liked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    PRIMARY KEY (user_id, track_id)
);

CREATE INDEX idx_liked_tracks_user_liked_at
    ON liked_tracks (user_id, liked_at DESC);

-- -----------------------------------------------------------------------------
-- 6. Listening History
-- -----------------------------------------------------------------------------
CREATE TABLE listening_history (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id    UUID        NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    played_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    listened_ms INTEGER     NOT NULL DEFAULT 0,
    completed   BOOLEAN     NOT NULL DEFAULT FALSE,
    skipped     BOOLEAN     NOT NULL DEFAULT FALSE,

    CONSTRAINT chk_listening_history_listened_ms_non_negative
        CHECK (listened_ms >= 0)
);

CREATE INDEX idx_listening_history_user_played_at
    ON listening_history (user_id, played_at DESC);
CREATE INDEX idx_listening_history_track_id
    ON listening_history (track_id);
