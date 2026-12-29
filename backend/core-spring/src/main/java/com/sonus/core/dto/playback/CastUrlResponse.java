package com.sonus.core.dto.playback;

import java.util.UUID;

public record CastUrlResponse(
        UUID trackId,
        String castUrl,
        String coverUrl,
        String title,
        String artist,
        String album,
        long durationMs,
        String mimeType,
        int expiresInSeconds
) {
}
