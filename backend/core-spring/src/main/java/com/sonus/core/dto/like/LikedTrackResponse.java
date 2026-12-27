package com.sonus.core.dto.like;

import com.sonus.core.dto.track.TrackResponse;
import java.time.Instant;

public record LikedTrackResponse(
        Instant likedAt,
        TrackResponse track
) {}
