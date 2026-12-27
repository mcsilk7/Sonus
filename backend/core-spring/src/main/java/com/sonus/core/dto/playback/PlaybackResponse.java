package com.sonus.core.dto.playback;

import java.util.UUID;

public record PlaybackResponse(
        UUID trackId,
        PlaybackMode mode,
        String streamUrl,
        String mimeType,
        boolean cached,
        Integer expiresInSeconds
) {}
