package com.sonus.core.dto.playlist;

import jakarta.validation.constraints.NotNull;
import java.util.UUID;

public record AddPlaylistTrackRequest(
        @NotNull(message = "trackId is required")
        UUID trackId
) {}
