package com.sonus.core.client.dto;

import java.util.List;
import java.util.UUID;

public record FastApiAutoplayRecommendationsResponseDto(
        List<UUID> seedTrackIds,
        List<FastApiRecommendedTrackDto> items
) {
}
