package com.sonus.core.domain.entity;

import com.sonus.core.domain.enums.SourceProvider;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.time.Instant;
import java.util.UUID;

/**
 * Unified track entity across YOUTUBE, SOUNDCLOUD, and LOCAL sources.
 * Note: The `audio_embedding vector(512)` column in `tracks` is intentionally
 * omitted here and managed exclusively by the internal FastAPI service.
 */
@Entity
@Table(
        name = "tracks",
        uniqueConstraints = @UniqueConstraint(
                name = "uq_tracks_provider_external_id",
                columnNames = {"source_provider", "external_id"}
        )
)
public class Track {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Enumerated(EnumType.STRING)
    @Column(name = "source_provider", nullable = false, length = 32)
    private SourceProvider sourceProvider;

    @Column(name = "external_id", nullable = false, length = 512)
    private String externalId;

    @Column(name = "title", nullable = false, length = 512)
    private String title;

    @Column(name = "artist", nullable = false, length = 512)
    private String artist;

    @Column(name = "album", length = 512)
    private String album;

    @Column(name = "duration_ms", nullable = false)
    private Integer durationMs;

    @Column(name = "cover_url", columnDefinition = "TEXT")
    private String coverUrl;

    @Column(name = "source_url", columnDefinition = "TEXT")
    private String sourceUrl;

    @Column(name = "storage_key", length = 512)
    private String storageKey;

    @Column(name = "mime_type", length = 128)
    private String mimeType;

    @Column(name = "file_size_bytes")
    private Long fileSizeBytes;

    @Column(name = "is_cached", nullable = false)
    private boolean cached;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected Track() {
    }

    public Track(
            SourceProvider sourceProvider,
            String externalId,
            String title,
            String artist,
            String album,
            Integer durationMs,
            String coverUrl,
            String sourceUrl
    ) {
        this.sourceProvider = sourceProvider;
        this.externalId = externalId;
        this.title = title;
        this.artist = artist;
        this.album = album;
        this.durationMs = durationMs != null ? durationMs : 0;
        this.coverUrl = coverUrl;
        this.sourceUrl = sourceUrl;
        this.cached = false;
    }

    @PrePersist
    void onCreate() {
        Instant now = Instant.now();
        this.createdAt = now;
        this.updatedAt = now;
        if (this.durationMs == null) {
            this.durationMs = 0;
        }
    }

    @PreUpdate
    void onUpdate() {
        this.updatedAt = Instant.now();
    }

    public UUID getId() {
        return id;
    }

    public SourceProvider getSourceProvider() {
        return sourceProvider;
    }

    public String getExternalId() {
        return externalId;
    }

    public String getTitle() {
        return title;
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public String getArtist() {
        return artist;
    }

    public void setArtist(String artist) {
        this.artist = artist;
    }

    public String getAlbum() {
        return album;
    }

    public void setAlbum(String album) {
        this.album = album;
    }

    public Integer getDurationMs() {
        return durationMs;
    }

    public void setDurationMs(Integer durationMs) {
        this.durationMs = durationMs;
    }

    public String getCoverUrl() {
        return coverUrl;
    }

    public void setCoverUrl(String coverUrl) {
        this.coverUrl = coverUrl;
    }

    public String getSourceUrl() {
        return sourceUrl;
    }

    public void setSourceUrl(String sourceUrl) {
        this.sourceUrl = sourceUrl;
    }

    public String getStorageKey() {
        return storageKey;
    }

    public void setStorageKey(String storageKey) {
        this.storageKey = storageKey;
    }

    public String getMimeType() {
        return mimeType;
    }

    public void setMimeType(String mimeType) {
        this.mimeType = mimeType;
    }

    public Long getFileSizeBytes() {
        return fileSizeBytes;
    }

    public void setFileSizeBytes(Long fileSizeBytes) {
        this.fileSizeBytes = fileSizeBytes;
    }

    public boolean isCached() {
        return cached;
    }

    public void setCached(boolean cached) {
        this.cached = cached;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
