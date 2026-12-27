package com.sonus.core.controller;

import com.sonus.core.dto.playlist.AddPlaylistTrackRequest;
import com.sonus.core.dto.playlist.CreatePlaylistRequest;
import com.sonus.core.dto.playlist.PlaylistDetailResponse;
import com.sonus.core.dto.playlist.PlaylistSummaryResponse;
import com.sonus.core.dto.playlist.ReorderPlaylistTracksRequest;
import com.sonus.core.dto.playlist.UpdatePlaylistRequest;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.PlaylistService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/playlists")
public class PlaylistController {

    private final PlaylistService playlistService;

    public PlaylistController(PlaylistService playlistService) {
        this.playlistService = playlistService;
    }

    @GetMapping
    public ResponseEntity<List<PlaylistSummaryResponse>> listMyPlaylists(
            @AuthenticationPrincipal SonusUserDetails principal
    ) {
        return ResponseEntity.ok(playlistService.getUserPlaylists(principal.getUserId()));
    }

    @PostMapping
    public ResponseEntity<PlaylistSummaryResponse> createPlaylist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @Valid @RequestBody CreatePlaylistRequest request
    ) {
        PlaylistSummaryResponse created = playlistService.createPlaylist(principal.getUserId(), request);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/{playlistId}")
    public ResponseEntity<PlaylistDetailResponse> getPlaylist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID playlistId
    ) {
        return ResponseEntity.ok(playlistService.getPlaylistDetail(principal.getUserId(), playlistId));
    }

    @PatchMapping("/{playlistId}")
    public ResponseEntity<PlaylistSummaryResponse> updatePlaylist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID playlistId,
            @Valid @RequestBody UpdatePlaylistRequest request
    ) {
        return ResponseEntity.ok(playlistService.updatePlaylist(principal.getUserId(), playlistId, request));
    }

    @DeleteMapping("/{playlistId}")
    public ResponseEntity<Void> deletePlaylist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID playlistId
    ) {
        playlistService.deletePlaylist(principal.getUserId(), playlistId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{playlistId}/tracks")
    public ResponseEntity<PlaylistDetailResponse> addTrackToPlaylist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID playlistId,
            @Valid @RequestBody AddPlaylistTrackRequest request
    ) {
        PlaylistDetailResponse updated = playlistService.addTrack(principal.getUserId(), playlistId, request);
        return ResponseEntity.status(HttpStatus.CREATED).body(updated);
    }

    @DeleteMapping("/{playlistId}/tracks/{trackId}")
    public ResponseEntity<PlaylistDetailResponse> removeTrackFromPlaylist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID playlistId,
            @PathVariable UUID trackId
    ) {
        return ResponseEntity.ok(playlistService.removeTrack(principal.getUserId(), playlistId, trackId));
    }

    @PutMapping("/{playlistId}/tracks/reorder")
    public ResponseEntity<PlaylistDetailResponse> reorderTracks(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID playlistId,
            @Valid @RequestBody ReorderPlaylistTracksRequest request
    ) {
        return ResponseEntity.ok(playlistService.reorderTracks(principal.getUserId(), playlistId, request));
    }
}
