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
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "listening_history")
public class ListeningHistory {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "track_id", nullable = false)
    private Track track;

    @Column(name = "played_at", nullable = false, updatable = false)
    private Instant playedAt;

    @Column(name = "listened_ms", nullable = false)
    private Integer listenedMs;

    @Column(name = "completed", nullable = false)
    private boolean completed;

    @Column(name = "skipped", nullable = false)
    private boolean skipped;

    protected ListeningHistory() {
    }

    public ListeningHistory(User user, Track track, Integer listenedMs, boolean completed, boolean skipped) {
        this(user, track, listenedMs, completed, skipped, null);
    }

    public ListeningHistory(
            User user,
            Track track,
            Integer listenedMs,
            boolean completed,
            boolean skipped,
            Instant playedAt
    ) {
        this.user = user;
        this.track = track;
        this.listenedMs = listenedMs != null ? listenedMs : 0;
        this.completed = completed;
        this.skipped = skipped;
        this.playedAt = playedAt;
    }

    @PrePersist
    void onCreate() {
        if (this.playedAt == null) {
            this.playedAt = Instant.now();
        }
        if (this.listenedMs == null) {
            this.listenedMs = 0;
        }
    }

    public UUID getId() {
        return id;
    }

    public User getUser() {
        return user;
    }

    public Track getTrack() {
        return track;
    }

    public Instant getPlayedAt() {
        return playedAt;
    }

    public Integer getListenedMs() {
        return listenedMs;
    }

    public boolean isCompleted() {
        return completed;
    }

    public boolean isSkipped() {
        return skipped;
    }
}
