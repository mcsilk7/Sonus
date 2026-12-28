package com.sonus.core.client.dto;

import java.util.List;

public record FastApiLyricsResponseDto(
        String externalId,
        boolean found,
        boolean hasTimestamps,
        String plainLyrics,
        List<SyncedLyricLineDto> syncedLyrics,
        String source
) {
    public record SyncedLyricLineDto(
            int startTimeMs,
            Integer endTimeMs,
            String text
    ) {}
}
