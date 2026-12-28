package com.sonus.core.dto.explore;

import java.util.List;

public record ArtistDetailResponse(
        String browseId,
        String name,
        String description,
        String subscribers,
        String bannerUrl,
        String thumbnailUrl,
        boolean saved,
        List<EnrichedTrackItem> topTracks,
        List<EnrichedTrackItem> topSongs,
        List<ArtistAlbumItem> albums,
        List<ArtistAlbumItem> singles,
        List<RelatedArtistItem> relatedArtists
) {
    public record ArtistAlbumItem(
            String browseId,
            String title,
            String year,
            String thumbnailUrl,
            String type
    ) {}

    public record RelatedArtistItem(
            String browseId,
            String name,
            String subscribers,
            String thumbnailUrl
    ) {}
}
