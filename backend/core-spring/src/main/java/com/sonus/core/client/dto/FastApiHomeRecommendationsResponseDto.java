package com.sonus.core.client.dto;

import java.util.List;
import java.util.UUID;

public record FastApiHomeRecommendationsResponseDto(
        UUID userId,
        boolean coldStart,
        List<FastApiRecommendedTrackDto> items
) {
}
