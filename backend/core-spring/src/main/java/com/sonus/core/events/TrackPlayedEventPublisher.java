package com.sonus.core.events;

import com.sonus.core.config.SonusProperties;
import java.util.LinkedHashMap;
import java.util.Map;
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
}
