package com.sonus.core.dto.explore;

import java.util.List;

public record SearchSuggestionsResponse(
        String query,
        List<String> suggestions
) {}
