package com.sonus.core.dto.explore;

import java.util.List;

public record AlbumDetailResponse(
        String browseId,
        String title,
        String artist,
        String artistBrowseId,
        String year,
        String description,
        int trackCount,
        String duration,
        String coverUrl,
        List<EnrichedTrackItem> tracks
) {}
