package com.sonus.core.client.dto;

import com.sonus.core.domain.enums.SourceProvider;
import java.util.UUID;

public record FastApiRecommendedTrackDto(
        UUID trackId,
        SourceProvider sourceProvider,
        String externalId,
        String title,
        String artist,
        String album,
        Integer durationMs,
        String coverUrl,
        String sourceUrl,
        boolean cached,
        double score,
        String reason
) {
}
