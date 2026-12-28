package com.sonus.core.client.dto;

import java.util.List;

public record FastApiExplorePlaylistDetailResponseDto(
        String playlistId,
        String title,
        String description,
        String author,
        String coverUrl,
        int trackCount,
        List<FastApiSearchTrackDto> tracks
) {}
