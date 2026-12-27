package com.sonus.core.controller;

import com.sonus.core.dto.playback.DownloadResponse;
import com.sonus.core.dto.playback.PlaybackResponse;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.PlaybackService;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

@RestController
@RequestMapping("/api/v1/tracks")
public class PlaybackController {

    private final PlaybackService playbackService;

    public PlaybackController(PlaybackService playbackService) {
        this.playbackService = playbackService;
    }

    @GetMapping("/{trackId}/playback")
    public ResponseEntity<PlaybackResponse> resolvePlayback(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID trackId
    ) {
        return ResponseEntity.ok(playbackService.resolvePlayback(principal.getUserId(), trackId));
    }

    @GetMapping("/{trackId}/download")
    public ResponseEntity<DownloadResponse> resolveDownload(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID trackId
    ) {
        return ResponseEntity.ok(playbackService.resolveDownload(principal.getUserId(), trackId));
    }

    @GetMapping("/{trackId}/stream")
    public ResponseEntity<StreamingResponseBody> streamTrack(
            @PathVariable UUID trackId,
            @RequestHeader(name = HttpHeaders.RANGE, required = false) String rangeHeader
    ) {
        return playbackService.streamTrack(trackId, rangeHeader);
    }
}
