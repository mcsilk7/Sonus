package com.sonus.core.controller;

import com.sonus.core.dto.playback.CastUrlResponse;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.CastService;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

@RestController
@RequestMapping("/api/v1")
public class CastController {

    private final CastService castService;

    public CastController(CastService castService) {
        this.castService = castService;
    }

    @PostMapping("/tracks/{trackId}/cast-url")
    public ResponseEntity<CastUrlResponse> createCastUrl(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID trackId,
            @RequestParam(name = "compat", defaultValue = "mp3") String compat
    ) {
        return ResponseEntity.ok(castService.generateCastUrl(principal.getUserId(), trackId, compat));
    }

    @GetMapping("/cast/stream/{castToken}")
    public ResponseEntity<StreamingResponseBody> streamForCast(
            @PathVariable String castToken,
            @RequestHeader(name = HttpHeaders.RANGE, required = false) String rangeHeader
    ) {
        return castService.streamCastAudio(castToken, rangeHeader, false);
    }

    @RequestMapping(value = "/cast/stream/{castToken}", method = RequestMethod.HEAD)
    public ResponseEntity<StreamingResponseBody> headForCast(
            @PathVariable String castToken,
            @RequestHeader(name = HttpHeaders.RANGE, required = false) String rangeHeader
    ) {
        return castService.streamCastAudio(castToken, rangeHeader, true);
    }
}
