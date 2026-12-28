package com.sonus.core.client.dto;

import java.util.List;

public record FastApiSearchSuggestionsResponseDto(
        String query,
        List<String> suggestions
) {}
