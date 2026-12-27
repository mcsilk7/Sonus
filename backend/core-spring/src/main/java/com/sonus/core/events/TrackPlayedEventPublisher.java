package com.sonus.core.events;

import com.sonus.core.config.SonusProperties;
import com.sonus.core.domain.entity.Track;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.connection.stream.RecordId;
import org.springframework.data.redis.connection.stream.StreamRecords;
import org.springframework.data.redis.connection.stream.StringRecord;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Component
public class TrackPlayedEventPublisher {

    private static final Logger log = LoggerFactory.getLogger(TrackPlayedEventPublisher.class);

    private final StringRedisTemplate redisTemplate;
    private final String streamKey;

    public TrackPlayedEventPublisher(StringRedisTemplate redisTemplate, SonusProperties properties) {
        this.redisTemplate = redisTemplate;
        this.streamKey = properties.redis().eventsStream();
    }

    public void publishAfterCommit(TrackPlayedEvent event) {
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    publishNow(event);
                }
            });
        } else {
            publishNow(event);
        }
    }

    public void publishNow(TrackPlayedEvent event) {
        Map<String, String> payload = new LinkedHashMap<>();
        payload.put("eventType", TrackPlayedEvent.EVENT_TYPE);
        payload.put("historyId", event.historyId().toString());
        payload.put("userId", event.userId().toString());
        payload.put("trackId", event.trackId().toString());
        payload.put("sourceProvider", event.sourceProvider().name());
        payload.put("externalId", event.externalId());
        payload.put("listenedMs", Integer.toString(event.listenedMs()));
        payload.put("completed", Boolean.toString(event.completed()));
        payload.put("skipped", Boolean.toString(event.skipped()));
        payload.put("playedAt", event.playedAt().toString());

        try {
            StringRecord record = StreamRecords.string(payload).withStreamKey(streamKey);
            RecordId recordId = redisTemplate.opsForStream().add(record);
            log.debug("Published TRACK_PLAYED event to stream {} with recordId={}", streamKey, recordId);
        } catch (RuntimeException ex) {
            log.error(
                    "Failed to publish TRACK_PLAYED event (historyId={}, userId={}, trackId={}) to Redis stream {}",
                    event.historyId(),
                    event.userId(),
                    event.trackId(),
                    streamKey,
                    ex
            );
        }
    }

    public void publishTrackLikedAfterCommit(UUID userId, Track track) {
        Runnable publishTask = () -> publishTrackLikedNow(userId, track);
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    publishTask.run();
                }
            });
        } else {
            publishTask.run();
        }
    }

    public void publishTrackLikedNow(UUID userId, Track track) {
        Map<String, String> payload = new LinkedHashMap<>();
        payload.put("eventType", "TRACK_LIKED");
        payload.put("userId", userId.toString());
        payload.put("trackId", track.getId().toString());
        payload.put("sourceProvider", track.getSourceProvider().name());
        payload.put("externalId", track.getExternalId());
        payload.put("likedAt", Instant.now().toString());

        try {
            StringRecord record = StreamRecords.string(payload).withStreamKey(streamKey);
            RecordId recordId = redisTemplate.opsForStream().add(record);
            log.debug("Published TRACK_LIKED event to stream {} with recordId={}", streamKey, recordId);
        } catch (RuntimeException ex) {
            log.error(
                    "Failed to publish TRACK_LIKED event (userId={}, trackId={}) to Redis stream {}",
                    userId,
                    track.getId(),
                    streamKey,
                    ex
            );
        }
    }
}
