package com.sonus.core.dto.playlist;

import com.sonus.core.domain.entity.Playlist;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record PlaylistSummaryResponse(
        UUID id,
        UUID ownerId,
        String ownerUsername,
        String name,
        String description,
        String coverUrl,
        List<String> coverUrls,
        boolean isPublic,
        long trackCount,
        Instant createdAt,
        Instant updatedAt
) {
    public static PlaylistSummaryResponse from(Playlist playlist, long trackCount) {
        return from(playlist, trackCount, List.of());
    }

    public static PlaylistSummaryResponse from(
            Playlist playlist,
            long trackCount,
            List<String> coverUrls
    ) {
        return new PlaylistSummaryResponse(
                playlist.getId(),
                playlist.getUser().getId(),
                playlist.getUser().getUsername(),
                playlist.getName(),
                playlist.getDescription(),
                playlist.getCoverUrl(),
                coverUrls != null ? coverUrls : List.of(),
                playlist.isPublic(),
                trackCount,
                playlist.getCreatedAt(),
                playlist.getUpdatedAt()
        );
    }
}
