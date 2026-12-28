package com.sonus.core.client.dto;

import java.util.List;

public record FastApiArtistDetailResponseDto(
        String browseId,
        String name,
        String description,
        String subscribers,
        String bannerUrl,
        String thumbnailUrl,
        List<FastApiSearchTrackDto> topTracks,
        List<FastApiSearchTrackDto> topSongs,
        List<ArtistAlbumDto> albums,
        List<ArtistAlbumDto> singles,
        List<RelatedArtistDto> relatedArtists
) {
    public record ArtistAlbumDto(
            String browseId,
            String title,
            String year,
            String thumbnailUrl,
            String type
    ) {}

    public record RelatedArtistDto(
            String browseId,
            String name,
            String subscribers,
            String thumbnailUrl
    ) {}
}
