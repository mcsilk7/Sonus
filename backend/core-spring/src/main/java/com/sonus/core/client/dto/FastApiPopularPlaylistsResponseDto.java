package com.sonus.core.client.dto;

import java.util.List;

public record FastApiPopularPlaylistsResponseDto(
        String country,
        List<PopularPlaylistSectionDto> sections
) {
    public record PopularPlaylistSectionDto(
            String id,
            String title,
            String subtitle,
            List<PopularPlaylistItemDto> playlists
    ) {}

    public record PopularPlaylistItemDto(
            String playlistId,
            String title,
            String description,
            String author,
            String thumbnailUrl,
            Integer trackCount,
            String badge
    ) {}
}
