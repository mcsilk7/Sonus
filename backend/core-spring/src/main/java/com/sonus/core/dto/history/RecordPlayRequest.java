package com.sonus.core.dto.history;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;

public record RecordPlayRequest(
        @NotNull(message = "trackId is required")
        UUID trackId,

        @Min(value = 0, message = "listenedMs must be >= 0")
        Integer listenedMs,

        boolean completed,

        boolean skipped
) {}
