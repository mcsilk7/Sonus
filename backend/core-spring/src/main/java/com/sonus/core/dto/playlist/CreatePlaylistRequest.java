package com.sonus.core.dto.playlist;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CreatePlaylistRequest(
        @NotBlank(message = "Playlist name is required")
        @Size(max = 255, message = "Playlist name must be at most 255 characters")
        String name,

        @Size(max = 4000, message = "Description must be at most 4000 characters")
        String description,

        String coverUrl,

        Boolean isPublic
) {}
