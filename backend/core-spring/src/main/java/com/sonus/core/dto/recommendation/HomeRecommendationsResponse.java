package com.sonus.core.dto.recommendation;

import java.util.List;

public record HomeRecommendationsResponse(
        boolean coldStart,
        List<RecommendedTrackResponse> items
) {
}
