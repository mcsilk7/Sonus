package com.sonus.core.events;

import com.sonus.core.domain.enums.SourceProvider;
import java.time.Instant;
import java.util.UUID;

public record TrackPlayedEvent(
        UUID historyId,
        UUID userId,
        UUID trackId,
        SourceProvider sourceProvider,
        String externalId,
        int listenedMs,
        boolean completed,
        boolean skipped,
        Instant playedAt
) {
    public static final String EVENT_TYPE = "TRACK_PLAYED";
}
