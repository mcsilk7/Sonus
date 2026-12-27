package com.sonus.core.dto.search;

import com.sonus.core.dto.track.TrackResponse;
import java.util.List;
import java.util.Map;

public record SearchResponse(
        String query,
        List<TrackResponse> results,
        Map<String, String> providerErrors
) {}
