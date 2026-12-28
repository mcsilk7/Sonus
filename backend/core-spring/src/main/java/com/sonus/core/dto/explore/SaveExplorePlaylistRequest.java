package com.sonus.core.dto.explore;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;

public record SaveExplorePlaylistRequest(
        @Size(max = 200) String name,
        @Size(max = 1000) String description,
        Boolean isPublic,
        @Min(1) @Max(100) Integer limit
) {}
