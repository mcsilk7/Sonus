package com.sonus.core.dto.recommendation;

import java.util.List;
import java.util.UUID;

public record AutoplayRecommendationsResponse(
        List<UUID> seedTrackIds,
        List<RecommendedTrackResponse> items
) {
}
