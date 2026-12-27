package com.sonus.core.controller;

import com.sonus.core.dto.common.PageResponse;
import com.sonus.core.dto.like.LikeStatusResponse;
import com.sonus.core.dto.like.LikedTrackResponse;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.LikeService;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/likes")
public class LikeController {

    private final LikeService likeService;

    public LikeController(LikeService likeService) {
        this.likeService = likeService;
    }

    @GetMapping
    public ResponseEntity<PageResponse<LikedTrackResponse>> getLikedTracks(
            @AuthenticationPrincipal SonusUserDetails principal,
            @RequestParam(name = "page", defaultValue = "0") int page,
            @RequestParam(name = "size", defaultValue = "20") int size
    ) {
        Pageable pageable = PageRequest.of(Math.max(0, page), Math.min(Math.max(1, size), 100));
        return ResponseEntity.ok(likeService.getLikedTracks(principal.getUserId(), pageable));
    }

    @PutMapping("/{trackId}")
    public ResponseEntity<LikeStatusResponse> likeTrack(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID trackId
    ) {
        return ResponseEntity.ok(likeService.likeTrack(principal.getUserId(), trackId));
    }

    @DeleteMapping("/{trackId}")
    public ResponseEntity<Void> unlikeTrack(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID trackId
    ) {
        likeService.unlikeTrack(principal.getUserId(), trackId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{trackId}/status")
    public ResponseEntity<LikeStatusResponse> getLikeStatus(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID trackId
    ) {
        return ResponseEntity.ok(likeService.getLikeStatus(principal.getUserId(), trackId));
    }
}
