package com.sonus.core.dto.explore;

import com.sonus.core.domain.entity.SavedArtist;
import java.time.Instant;
import java.util.UUID;

public record SavedArtistResponse(
        UUID id,
        String browseId,
        String name,
        String subscribers,
        String thumbnailUrl,
        Instant savedAt
) {
    public static SavedArtistResponse from(SavedArtist entity) {
        return new SavedArtistResponse(
                entity.getId(),
                entity.getBrowseId(),
                entity.getName(),
                entity.getSubscribers(),
                entity.getThumbnailUrl(),
                entity.getSavedAt()
        );
    }
}
