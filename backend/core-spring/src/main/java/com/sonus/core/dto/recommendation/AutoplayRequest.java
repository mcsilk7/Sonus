package com.sonus.core.dto.recommendation;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

public record AutoplayRequest(
        @NotEmpty(message = "trackIds must contain 1 to 3 track UUIDs")
        @Size(min = 1, max = 3, message = "trackIds must contain 1 to 3 track UUIDs")
        List<UUID> trackIds,

        @Size(max = 200, message = "excludeTrackIds must contain at most 200 track UUIDs")
        List<UUID> excludeTrackIds,

        @Min(value = 1, message = "limit must be at least 1")
        @Max(value = 30, message = "limit must be at most 30")
        Integer limit
) {
}
