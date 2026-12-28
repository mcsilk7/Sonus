package com.sonus.core.client.dto;

import com.sonus.core.domain.enums.SourceProvider;
import java.util.UUID;

public record FastApiSearchTrackDto(
        UUID trackId,
        SourceProvider sourceProvider,
        String externalId,
        String title,
        String artist,
        String artistBrowseId,
        String album,
        String albumBrowseId,
        Integer durationMs,
        String coverUrl,
        String sourceUrl
) {}
