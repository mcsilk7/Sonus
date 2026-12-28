package com.sonus.core.client.dto;

import java.util.List;

public record FastApiMoodPlaylistsResponseDto(
        String params,
        List<MoodPlaylistDto> playlists
) {
    public record MoodPlaylistDto(
            String playlistId,
            String title,
            String description,
            String author,
            String thumbnailUrl
    ) {}
}
