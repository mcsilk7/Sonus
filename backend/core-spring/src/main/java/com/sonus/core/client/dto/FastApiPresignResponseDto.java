package com.sonus.core.client.dto;

import java.util.UUID;

public record FastApiPresignResponseDto(
        UUID trackId,
        String presignedUrl,
        String storageKey,
        String mimeType,
        int expiresInSeconds
) {}
