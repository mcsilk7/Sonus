package com.sonus.core.client.dto;

import java.util.List;

public record FastApiAlbumDetailResponseDto(
        String browseId,
        String title,
        String artist,
        String artistBrowseId,
        String year,
        String description,
        int trackCount,
        String duration,
        String coverUrl,
        List<FastApiSearchTrackDto> tracks
) {}
