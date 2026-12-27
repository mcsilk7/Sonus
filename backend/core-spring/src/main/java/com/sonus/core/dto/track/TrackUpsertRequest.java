package com.sonus.core.dto.track;

import com.sonus.core.domain.enums.SourceProvider;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record TrackUpsertRequest(
        @NotNull(message = "sourceProvider is required")
        SourceProvider sourceProvider,

        @NotBlank(message = "externalId is required")
        @Size(max = 512, message = "externalId must be at most 512 characters")
        String externalId,

        @NotBlank(message = "title is required")
        @Size(max = 512, message = "title must be at most 512 characters")
        String title,

        @NotBlank(message = "artist is required")
        @Size(max = 512, message = "artist must be at most 512 characters")
        String artist,

        @Size(max = 512, message = "album must be at most 512 characters")
        String album,

        @Min(value = 0, message = "durationMs must be >= 0")
        Integer durationMs,

        String coverUrl,

        String sourceUrl
) {}
