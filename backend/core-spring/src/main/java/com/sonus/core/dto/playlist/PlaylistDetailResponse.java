package com.sonus.core.dto.playlist;

import com.sonus.core.domain.entity.Playlist;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record PlaylistDetailResponse(
        UUID id,
        UUID ownerId,
        String ownerUsername,
        String name,
        String description,
        String coverUrl,
        boolean isPublic,
        List<PlaylistTrackItemResponse> tracks,
        Instant createdAt,
        Instant updatedAt
) {
    public static PlaylistDetailResponse from(Playlist playlist, List<PlaylistTrackItemResponse> tracks) {
        return new PlaylistDetailResponse(
                playlist.getId(),
                playlist.getUser().getId(),
                playlist.getUser().getUsername(),
                playlist.getName(),
                playlist.getDescription(),
                playlist.getCoverUrl(),
                playlist.isPublic(),
                tracks,
                playlist.getCreatedAt(),
                playlist.getUpdatedAt()
        );
    }
}
