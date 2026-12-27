package com.sonus.core.controller;

import com.sonus.core.dto.common.PageResponse;
import com.sonus.core.dto.track.TrackResponse;
import com.sonus.core.dto.track.TrackUpsertRequest;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.TrackService;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/tracks")
public class TrackController {

    private final TrackService trackService;

    public TrackController(TrackService trackService) {
        this.trackService = trackService;
    }

    @GetMapping
    public ResponseEntity<PageResponse<TrackResponse>> listTracks(
            @AuthenticationPrincipal SonusUserDetails principal,
            @RequestParam(name = "q", required = false) String query,
            @RequestParam(name = "page", defaultValue = "0") int page,
            @RequestParam(name = "size", defaultValue = "20") int size
    ) {
        Pageable pageable = PageRequest.of(
                Math.max(0, page),
                Math.min(Math.max(1, size), 100),
                Sort.by(Sort.Direction.DESC, "createdAt")
        );
        return ResponseEntity.ok(trackService.listTracks(principal.getUserId(), query, pageable));
    }

    @GetMapping("/{trackId}")
    public ResponseEntity<TrackResponse> getTrack(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID trackId
    ) {
        return ResponseEntity.ok(trackService.getTrack(principal.getUserId(), trackId));
    }

    @PostMapping
    public ResponseEntity<TrackResponse> upsertTrack(
            @AuthenticationPrincipal SonusUserDetails principal,
            @Valid @RequestBody TrackUpsertRequest request
    ) {
        return ResponseEntity.ok(trackService.upsertTrack(principal.getUserId(), request));
    }
}
