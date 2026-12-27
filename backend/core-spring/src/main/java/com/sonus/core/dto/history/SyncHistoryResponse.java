package com.sonus.core.dto.history;

import java.util.List;

public record SyncHistoryResponse(
        int syncedCount,
        int skippedMissingTracks,
        List<ListeningHistoryResponse> items
) {}
