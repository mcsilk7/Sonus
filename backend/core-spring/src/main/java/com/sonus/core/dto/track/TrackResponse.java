package com.sonus.core.dto.track;

import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.enums.SourceProvider;
import java.time.Instant;
import java.util.UUID;

public record TrackResponse(
        UUID id,
        SourceProvider sourceProvider,
        String externalId,
        String title,
        String artist,
        String album,
        Integer durationMs,
        String coverUrl,
        String sourceUrl,
        boolean cached,
        boolean liked,
        Instant createdAt,
        String artistBrowseId,
        String albumBrowseId
) {
    public static TrackResponse from(Track track, boolean liked) {
        return from(track, liked, null, null);
    }

    public static TrackResponse from(
            Track track,
            boolean liked,
            String artistBrowseId,
            String albumBrowseId
    ) {
        return new TrackResponse(
                track.getId(),
                track.getSourceProvider(),
                track.getExternalId(),
                track.getTitle(),
                track.getArtist(),
                track.getAlbum(),
                track.getDurationMs(),
                track.getCoverUrl(),
                track.getSourceUrl(),
                track.isCached(),
                liked,
                track.getCreatedAt(),
                artistBrowseId,
                albumBrowseId
        );
    }
}
