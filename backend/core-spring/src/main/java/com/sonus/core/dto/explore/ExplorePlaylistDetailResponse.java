package com.sonus.core.dto.explore;

import java.util.List;

public record ExplorePlaylistDetailResponse(
        String playlistId,
        String title,
        String description,
        String author,
        String coverUrl,
        int trackCount,
        List<EnrichedTrackItem> tracks
) {}
