package com.sonus.core.dto.explore;

import com.sonus.core.domain.entity.SavedAlbum;
import java.time.Instant;
import java.util.UUID;

public record SavedAlbumResponse(
        UUID id,
        String browseId,
        String title,
        String artist,
        String artistBrowseId,
        String year,
        String coverUrl,
        int trackCount,
        Instant savedAt
) {
    public static SavedAlbumResponse from(SavedAlbum entity) {
        return new SavedAlbumResponse(
                entity.getId(),
                entity.getBrowseId(),
                entity.getTitle(),
                entity.getArtist(),
                entity.getArtistBrowseId(),
                entity.getReleaseYear(),
                entity.getCoverUrl(),
                entity.getTrackCount() != null ? entity.getTrackCount() : 0,
                entity.getSavedAt()
        );
    }
}
