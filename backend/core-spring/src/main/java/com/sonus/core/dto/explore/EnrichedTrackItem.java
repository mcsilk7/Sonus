package com.sonus.core.dto.explore;

import com.sonus.core.dto.track.TrackResponse;
import java.util.UUID;

public record EnrichedTrackItem(
        TrackResponse track,
        UUID sonusId,
        boolean isLiked,
        String artistBrowseId,
        String albumBrowseId,
        String rank,
        String trend
) {}
