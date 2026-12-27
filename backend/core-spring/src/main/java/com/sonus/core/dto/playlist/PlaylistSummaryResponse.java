package com.sonus.core.dto.playlist;

import com.sonus.core.domain.entity.Playlist;
import java.time.Instant;
import java.util.UUID;

public record PlaylistSummaryResponse(
        UUID id,
        UUID ownerId,
        String ownerUsername,
        String name,
        String description,
        String coverUrl,
        boolean isPublic,
        long trackCount,
        Instant createdAt,
        Instant updatedAt
) {
    public static PlaylistSummaryResponse from(Playlist playlist, long trackCount) {
        return new PlaylistSummaryResponse(
                playlist.getId(),
                playlist.getUser().getId(),
                playlist.getUser().getUsername(),
                playlist.getName(),
                playlist.getDescription(),
                playlist.getCoverUrl(),
                playlist.isPublic(),
                trackCount,
                playlist.getCreatedAt(),
                playlist.getUpdatedAt()
        );
    }
}
