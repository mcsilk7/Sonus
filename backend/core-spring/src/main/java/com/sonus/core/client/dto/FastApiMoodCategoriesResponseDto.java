package com.sonus.core.client.dto;

import java.util.List;

public record FastApiMoodCategoriesResponseDto(
        List<MoodSectionDto> sections
) {
    public record MoodSectionDto(
            String title,
            List<MoodItemDto> items
    ) {}

    public record MoodItemDto(
            String title,
            String params
    ) {}
}
