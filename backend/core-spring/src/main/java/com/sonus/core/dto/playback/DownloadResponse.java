package com.sonus.core.dto.playback;

import java.util.UUID;

public record DownloadResponse(
        UUID trackId,
        PlaybackMode mode,
        String downloadUrl,
        Long fileSizeBytes,
        String mimeType,
        String coverUrl,
        String suggestedFileName,
        boolean cached,
        Integer expiresInSeconds
) {}
