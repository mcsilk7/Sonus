package com.sonus.core.controller;

import com.sonus.core.dto.explore.AlbumDetailResponse;
import com.sonus.core.dto.explore.ArtistDetailResponse;
import com.sonus.core.dto.explore.ExploreChartsResponse;
import com.sonus.core.dto.explore.ExplorePlaylistDetailResponse;
import com.sonus.core.dto.explore.LyricsResponse;
import com.sonus.core.dto.explore.MoodCategoriesResponse;
import com.sonus.core.dto.explore.MoodPlaylistsResponse;
import com.sonus.core.dto.explore.PopularPlaylistsResponse;
import com.sonus.core.dto.explore.SavedAlbumResponse;
import com.sonus.core.dto.explore.SavedArtistResponse;
import com.sonus.core.dto.explore.SaveExplorePlaylistRequest;
import com.sonus.core.dto.playlist.PlaylistDetailResponse;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.MetadataExploreService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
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

    @GetMapping("/artists/saved")
    public ResponseEntity<List<SavedArtistResponse>> getSavedArtists(
            @AuthenticationPrincipal SonusUserDetails principal
    ) {
        return ResponseEntity.ok(metadataExploreService.getSavedArtists(principal.getUserId()));
    }

    @GetMapping("/artists/{browseId}")
    public ResponseEntity<ArtistDetailResponse> getArtist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable String browseId
    ) {
        return ResponseEntity.ok(metadataExploreService.getArtist(principal.getUserId(), browseId));
    }

    @PostMapping("/artists/{browseId}/save")
    public ResponseEntity<SavedArtistResponse> saveArtist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable String browseId
    ) {
        SavedArtistResponse saved = metadataExploreService.saveArtist(principal.getUserId(), browseId);
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    @DeleteMapping("/artists/{browseId}/save")
    public ResponseEntity<Void> unsaveArtist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable String browseId
    ) {
        metadataExploreService.unsaveArtist(principal.getUserId(), browseId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/albums/saved")
    public ResponseEntity<List<SavedAlbumResponse>> getSavedAlbums(
            @AuthenticationPrincipal SonusUserDetails principal
    ) {
        return ResponseEntity.ok(metadataExploreService.getSavedAlbums(principal.getUserId()));
    }

    @GetMapping("/albums/{browseId}")
    public ResponseEntity<AlbumDetailResponse> getAlbum(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable String browseId
    ) {
        return ResponseEntity.ok(metadataExploreService.getAlbum(principal.getUserId(), browseId));
    }

    @PostMapping("/albums/{browseId}/save")
    public ResponseEntity<SavedAlbumResponse> saveAlbum(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable String browseId
    ) {
        SavedAlbumResponse saved = metadataExploreService.saveAlbum(principal.getUserId(), browseId);
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    @DeleteMapping("/albums/{browseId}/save")
    public ResponseEntity<Void> unsaveAlbum(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable String browseId
    ) {
        metadataExploreService.unsaveAlbum(principal.getUserId(), browseId);
        return ResponseEntity.noContent().build();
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

    @GetMapping("/explore/popular-playlists")
    public ResponseEntity<PopularPlaylistsResponse> getPopularPlaylists(
            @RequestParam(name = "country", defaultValue = "PL") String country
    ) {
        return ResponseEntity.ok(metadataExploreService.getPopularPlaylists(country));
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

    @PostMapping("/explore/playlists/{playlistId}/save")
    public ResponseEntity<PlaylistDetailResponse> saveExplorePlaylist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable String playlistId,
            @Valid @RequestBody(required = false) SaveExplorePlaylistRequest request
    ) {
        PlaylistDetailResponse saved = metadataExploreService.saveExplorePlaylist(
                principal.getUserId(),
                playlistId,
                request
        );
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }
}
