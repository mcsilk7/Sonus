package com.sonus.core.dto.playlist;

import jakarta.validation.constraints.NotEmpty;
import java.util.List;
import java.util.UUID;

public record ReorderPlaylistTracksRequest(
        @NotEmpty(message = "trackIds must not be empty")
        List<UUID> trackIds
) {}
