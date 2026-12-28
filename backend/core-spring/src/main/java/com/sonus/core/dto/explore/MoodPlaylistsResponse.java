package com.sonus.core.dto.explore;

import java.util.List;

public record MoodPlaylistsResponse(
        String params,
        List<MoodPlaylistItem> playlists
) {
    public record MoodPlaylistItem(
            String playlistId,
            String title,
            String description,
            String author,
            String thumbnailUrl
    ) {}
}
