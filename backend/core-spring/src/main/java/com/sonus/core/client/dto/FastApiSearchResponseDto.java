package com.sonus.core.client.dto;

import java.util.List;
import java.util.Map;

public record FastApiSearchResponseDto(
        String query,
        List<FastApiSearchTrackDto> results,
        Map<String, String> providerErrors
) {}
