package com.sonus.core.domain.entity;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.MapsId;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "liked_tracks")
public class LikedTrack {

    @EmbeddedId
    private LikedTrackId id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @MapsId("userId")
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @MapsId("trackId")
    @JoinColumn(name = "track_id", nullable = false)
    private Track track;

    @Column(name = "liked_at", nullable = false, updatable = false)
    private Instant likedAt;

    protected LikedTrack() {
    }

    public LikedTrack(User user, Track track) {
        this.id = new LikedTrackId(user.getId(), track.getId());
        this.user = user;
        this.track = track;
    }

    @PrePersist
    void onCreate() {
        if (this.likedAt == null) {
            this.likedAt = Instant.now();
        }
    }

    public LikedTrackId getId() {
        return id;
    }

    public User getUser() {
        return user;
    }

    public Track getTrack() {
        return track;
    }

    public Instant getLikedAt() {
        return likedAt;
    }
}
