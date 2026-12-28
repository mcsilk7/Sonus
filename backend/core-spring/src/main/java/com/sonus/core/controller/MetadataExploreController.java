package com.sonus.core.controller;

import com.sonus.core.dto.explore.AlbumDetailResponse;
import com.sonus.core.dto.explore.ArtistDetailResponse;
import com.sonus.core.dto.explore.ExploreChartsResponse;
import com.sonus.core.dto.explore.ExplorePlaylistDetailResponse;
import com.sonus.core.dto.explore.LyricsResponse;
import com.sonus.core.dto.explore.MoodCategoriesResponse;
import com.sonus.core.dto.explore.MoodPlaylistsResponse;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.MetadataExploreService;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class MetadataExploreController {

    private final MetadataExploreService metadataExploreService;

    public MetadataExploreController(MetadataExploreService metadataExploreService) {
        this.metadataExploreService = metadataExploreService;
    }

    @GetMapping("/tracks/{trackId}/lyrics")
    public ResponseEntity<LyricsResponse> getTrackLyrics(@PathVariable UUID trackId) {
        return ResponseEntity.ok(metadataExploreService.getTrackLyrics(trackId));
    }

    @GetMapping("/artists/{browseId}")
    public ResponseEntity<ArtistDetailResponse> getArtist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable String browseId
    ) {
        return ResponseEntity.ok(metadataExploreService.getArtist(principal.getUserId(), browseId));
    }

    @GetMapping("/albums/{browseId}")
    public ResponseEntity<AlbumDetailResponse> getAlbum(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable String browseId
    ) {
        return ResponseEntity.ok(metadataExploreService.getAlbum(principal.getUserId(), browseId));
    }

    @GetMapping("/explore/charts")
    public ResponseEntity<ExploreChartsResponse> getExploreCharts(
            @AuthenticationPrincipal SonusUserDetails principal,
            @RequestParam(name = "country", defaultValue = "PL") String country
    ) {
        return ResponseEntity.ok(metadataExploreService.getExploreCharts(principal.getUserId(), country));
    }

    @GetMapping("/explore/moods")
    public ResponseEntity<MoodCategoriesResponse> getExploreMoods() {
        return ResponseEntity.ok(metadataExploreService.getExploreMoods());
    }

    @GetMapping("/explore/moods/{params}")
    public ResponseEntity<MoodPlaylistsResponse> getExploreMoodPlaylists(
            @PathVariable String params
    ) {
        return ResponseEntity.ok(metadataExploreService.getExploreMoodPlaylists(params));
    }

    @GetMapping("/explore/playlists/{playlistId}")
    public ResponseEntity<ExplorePlaylistDetailResponse> getExplorePlaylist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable String playlistId,
            @RequestParam(name = "limit", defaultValue = "50") int limit
    ) {
        return ResponseEntity.ok(
                metadataExploreService.getExplorePlaylist(principal.getUserId(), playlistId, limit)
        );
    }
}
