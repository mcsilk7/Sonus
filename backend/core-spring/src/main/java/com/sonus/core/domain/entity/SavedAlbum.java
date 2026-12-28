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
        name = "saved_albums",
        uniqueConstraints = @UniqueConstraint(
                name = "uq_saved_albums_user_browse_id",
                columnNames = {"user_id", "browse_id"}
        )
)
public class SavedAlbum {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @Column(name = "browse_id", nullable = false, length = 128)
    private String browseId;

    @Column(name = "title", nullable = false, length = 255)
    private String title;

    @Column(name = "artist", nullable = false, length = 255)
    private String artist;

    @Column(name = "artist_browse_id", length = 128)
    private String artistBrowseId;

    @Column(name = "release_year", length = 32)
    private String releaseYear;

    @Column(name = "cover_url", columnDefinition = "TEXT")
    private String coverUrl;

    @Column(name = "track_count", nullable = false)
    private Integer trackCount;

    @Column(name = "saved_at", nullable = false, updatable = false)
    private Instant savedAt;

    protected SavedAlbum() {
    }

    public SavedAlbum(
            User user,
            String browseId,
            String title,
            String artist,
            String artistBrowseId,
            String releaseYear,
            String coverUrl,
            Integer trackCount
    ) {
        this.user = user;
        this.browseId = browseId;
        this.title = title;
        this.artist = artist;
        this.artistBrowseId = artistBrowseId;
        this.releaseYear = releaseYear;
        this.coverUrl = coverUrl;
        this.trackCount = trackCount != null && trackCount >= 0 ? trackCount : 0;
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

    public String getArtistBrowseId() {
        return artistBrowseId;
    }

    public void setArtistBrowseId(String artistBrowseId) {
        this.artistBrowseId = artistBrowseId;
    }

    public String getReleaseYear() {
        return releaseYear;
    }

    public void setReleaseYear(String releaseYear) {
        this.releaseYear = releaseYear;
    }

    public String getCoverUrl() {
        return coverUrl;
    }

    public void setCoverUrl(String coverUrl) {
        this.coverUrl = coverUrl;
    }

    public Integer getTrackCount() {
        return trackCount;
    }

    public void setTrackCount(Integer trackCount) {
        this.trackCount = trackCount != null && trackCount >= 0 ? trackCount : 0;
    }

    public Instant getSavedAt() {
        return savedAt;
    }
}
