package com.sonus.core.dto.history;

import com.sonus.core.domain.entity.ListeningHistory;
import com.sonus.core.dto.track.TrackResponse;
import java.time.Instant;
import java.util.UUID;

public record ListeningHistoryResponse(
        UUID id,
        Instant playedAt,
        int listenedMs,
        boolean completed,
        boolean skipped,
        TrackResponse track
) {
    public static ListeningHistoryResponse from(ListeningHistory history, boolean liked) {
        return new ListeningHistoryResponse(
                history.getId(),
                history.getPlayedAt(),
                history.getListenedMs(),
                history.isCompleted(),
                history.isSkipped(),
                TrackResponse.from(history.getTrack(), liked)
        );
    }
}
