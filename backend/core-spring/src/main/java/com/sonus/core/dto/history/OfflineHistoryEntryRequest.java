package com.sonus.core.dto.history;

import com.fasterxml.jackson.annotation.JsonAlias;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.UUID;

public record OfflineHistoryEntryRequest(
        @NotNull(message = "trackId is required")
        UUID trackId,

        @JsonAlias("durationListenedMs")
        @Min(value = 0, message = "listenedMs must be >= 0")
        Integer listenedMs,

        boolean completed,

        boolean skipped,

        @NotNull(message = "playedAt is required")
        Instant playedAt
) {}
