package com.sonus.core.dto.explore;

import java.util.List;

public record PopularPlaylistsResponse(
        String country,
        List<PopularPlaylistSection> sections
) {
    public record PopularPlaylistSection(
            String id,
            String title,
            String subtitle,
            List<PopularPlaylistItem> playlists
    ) {}

    public record PopularPlaylistItem(
            String playlistId,
            String title,
            String description,
            String author,
            String thumbnailUrl,
            Integer trackCount,
            String badge
    ) {}
}
