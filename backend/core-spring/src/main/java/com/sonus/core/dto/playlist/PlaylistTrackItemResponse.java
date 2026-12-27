package com.sonus.core.dto.playlist;

import com.sonus.core.dto.track.TrackResponse;
import java.time.Instant;

public record PlaylistTrackItemResponse(
        int position,
        Instant addedAt,
        TrackResponse track
) {}
