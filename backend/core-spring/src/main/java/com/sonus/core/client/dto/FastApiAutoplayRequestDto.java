package com.sonus.core.client.dto;

import java.util.List;
import java.util.UUID;

public record FastApiAutoplayRequestDto(
        List<UUID> trackIds,
        List<UUID> excludeTrackIds,
        UUID userId,
        int limit
) {
}
