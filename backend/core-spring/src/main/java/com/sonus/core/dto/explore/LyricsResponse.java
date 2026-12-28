package com.sonus.core.dto.explore;

import java.util.List;
import java.util.UUID;

public record LyricsResponse(
        UUID trackId,
        String externalId,
        boolean found,
        boolean hasTimestamps,
        String plainLyrics,
        List<SyncedLyricLine> syncedLyrics,
        String source
) {
    public record SyncedLyricLine(
            int startTimeMs,
            Integer endTimeMs,
            String text
    ) {}
}
