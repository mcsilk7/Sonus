package com.sonus.core.dto.playlist;

import jakarta.validation.constraints.Size;

public record UpdatePlaylistRequest(
        @Size(min = 1, max = 255, message = "Playlist name must be between 1 and 255 characters")
        String name,

        @Size(max = 4000, message = "Description must be at most 4000 characters")
        String description,

        String coverUrl,

        Boolean isPublic
) {}
