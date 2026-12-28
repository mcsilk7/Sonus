package com.sonus.core.dto.explore;

import java.util.List;

public record ExploreChartsResponse(
        String country,
        List<EnrichedTrackItem> songs,
        List<EnrichedTrackItem> trending,
        List<ChartArtistItem> artists
) {
    public record ChartArtistItem(
            String browseId,
            String name,
            String subscribers,
            String rank,
            String trend,
            String thumbnailUrl
    ) {}
}
