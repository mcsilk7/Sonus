package com.sonus.core.client.dto;

import com.sonus.core.domain.enums.SourceProvider;
import java.util.List;
import java.util.UUID;

public record FastApiExploreChartsResponseDto(
        String country,
        List<ChartTrackDto> songs,
        List<ChartTrackDto> trending,
        List<ChartArtistDto> artists
) {
    public record ChartTrackDto(
            UUID trackId,
            SourceProvider sourceProvider,
            String externalId,
            String title,
            String artist,
            String artistBrowseId,
            String album,
            String albumBrowseId,
            Integer durationMs,
            String coverUrl,
            String sourceUrl,
            String rank,
            String trend
    ) {
        public FastApiSearchTrackDto toSearchTrackDto() {
            return new FastApiSearchTrackDto(
                    trackId,
                    sourceProvider,
                    externalId,
                    title,
                    artist,
                    artistBrowseId,
                    album,
                    albumBrowseId,
                    durationMs,
                    coverUrl,
                    sourceUrl
            );
        }
    }

    public record ChartArtistDto(
            String browseId,
            String name,
            String subscribers,
            String rank,
            String trend,
            String thumbnailUrl
    ) {}
}
