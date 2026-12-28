package com.sonus.core.dto.explore;

import java.util.List;

public record MoodCategoriesResponse(
        List<MoodSection> sections
) {
    public record MoodSection(
            String title,
            List<MoodItem> items
    ) {}

    public record MoodItem(
            String title,
            String params
    ) {}
}
