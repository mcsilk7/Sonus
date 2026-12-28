package com.sonus.core.domain.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(
        name = "saved_artists",
        uniqueConstraints = @UniqueConstraint(
                name = "uq_saved_artists_user_browse_id",
                columnNames = {"user_id", "browse_id"}
        )
)
public class SavedArtist {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @Column(name = "browse_id", nullable = false, length = 128)
    private String browseId;

    @Column(name = "name", nullable = false, length = 255)
    private String name;

    @Column(name = "subscribers", length = 128)
    private String subscribers;

    @Column(name = "thumbnail_url", columnDefinition = "TEXT")
    private String thumbnailUrl;

    @Column(name = "saved_at", nullable = false, updatable = false)
    private Instant savedAt;

    protected SavedArtist() {
    }

    public SavedArtist(
            User user,
            String browseId,
            String name,
            String subscribers,
            String thumbnailUrl
    ) {
        this.user = user;
        this.browseId = browseId;
        this.name = name;
        this.subscribers = subscribers;
        this.thumbnailUrl = thumbnailUrl;
        this.savedAt = Instant.now();
    }

    @PrePersist
    void onCreate() {
        if (this.savedAt == null) {
            this.savedAt = Instant.now();
        }
    }

    public UUID getId() {
        return id;
    }

    public User getUser() {
        return user;
    }

    public String getBrowseId() {
        return browseId;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public String getSubscribers() {
        return subscribers;
    }

    public void setSubscribers(String subscribers) {
        this.subscribers = subscribers;
    }

    public String getThumbnailUrl() {
        return thumbnailUrl;
    }

    public void setThumbnailUrl(String thumbnailUrl) {
        this.thumbnailUrl = thumbnailUrl;
    }

    public Instant getSavedAt() {
        return savedAt;
    }
}
