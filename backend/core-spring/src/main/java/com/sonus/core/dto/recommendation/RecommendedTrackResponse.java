package com.sonus.core.dto.recommendation;

import com.sonus.core.dto.track.TrackResponse;

public record RecommendedTrackResponse(
        TrackResponse track,
        boolean isLiked,
        double score,
        String reason
) {
}
