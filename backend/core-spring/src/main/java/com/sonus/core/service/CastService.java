package com.sonus.core.service;

import com.sonus.core.client.MediaEngineClient;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.dto.playback.CastUrlResponse;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.security.JwtService;
import io.jsonwebtoken.JwtException;
import java.io.IOException;
import java.io.InputStream;
import java.net.http.HttpResponse;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;

@Service
public class CastService {

    private static final String DLNA_CONTENT_FEATURES =
            "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000";

    private final TrackRepository trackRepository;
    private final MediaEngineClient mediaEngineClient;
    private final JwtService jwtService;

    public CastService(
            TrackRepository trackRepository,
            MediaEngineClient mediaEngineClient,
            JwtService jwtService
    ) {
        this.trackRepository = trackRepository;
        this.mediaEngineClient = mediaEngineClient;
        this.jwtService = jwtService;
    }

    @Transactional(readOnly = true)
    public CastUrlResponse generateCastUrl(UUID userId, UUID trackId, String compat) {
        Track track = trackRepository.findById(trackId)
                .orElseThrow(() -> new ResourceNotFoundException("Track not found: " + trackId));

        String normalizedCompat = (compat == null || compat.isBlank()) ? "mp3" : compat.trim().toLowerCase();
        if (!"mp3".equals(normalizedCompat) && !"original".equals(normalizedCompat)) {
            normalizedCompat = "mp3";
        }

        String castToken = jwtService.generateCastToken(userId, trackId, normalizedCompat);
        String castUrl = ServletUriComponentsBuilder.fromCurrentContextPath()
                .path("/api/v1/cast/stream/{castToken}")
                .buildAndExpand(castToken)
                .toUriString();

        String resolvedMime = "mp3".equals(normalizedCompat)
                ? "audio/mpeg"
                : (track.getMimeType() != null && !track.getMimeType().isBlank()
                        ? track.getMimeType()
                        : "audio/mpeg");

        return new CastUrlResponse(
                track.getId(),
                castUrl,
                track.getCoverUrl(),
                track.getTitle(),
                track.getArtist(),
                track.getAlbum(),
                track.getDurationMs() != null ? track.getDurationMs() : 0L,
                resolvedMime,
                (int) (JwtService.CAST_TOKEN_EXPIRATION_MS / 1000L)
        );
    }

    public ResponseEntity<StreamingResponseBody> streamCastAudio(
            String castToken,
            String rangeHeader,
            boolean headOnly
    ) {
        JwtService.CastTokenPayload payload;
        try {
            payload = jwtService.parseAndValidateCastToken(castToken);
        } catch (JwtException ex) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        if (!trackRepository.existsById(payload.trackId())) {
            throw new ResourceNotFoundException("Track not found: " + payload.trackId());
        }

        String compatParam = "original".equalsIgnoreCase(payload.compat()) ? null : "mp3";
        HttpResponse<InputStream> upstream = mediaEngineClient.openStream(
                payload.trackId(),
                rangeHeader,
                compatParam
        );

        HttpHeaders responseHeaders = new HttpHeaders();
        upstream.headers().firstValue(HttpHeaders.CONTENT_TYPE)
                .ifPresentOrElse(
                        value -> responseHeaders.set(HttpHeaders.CONTENT_TYPE, value),
                        () -> responseHeaders.set(HttpHeaders.CONTENT_TYPE, "audio/mpeg")
                );
        upstream.headers().firstValue(HttpHeaders.CONTENT_LENGTH)
                .ifPresent(value -> responseHeaders.set(HttpHeaders.CONTENT_LENGTH, value));
        upstream.headers().firstValue(HttpHeaders.CONTENT_RANGE)
                .ifPresent(value -> responseHeaders.set(HttpHeaders.CONTENT_RANGE, value));
        upstream.headers().firstValue(HttpHeaders.ACCEPT_RANGES)
                .ifPresentOrElse(
                        value -> responseHeaders.set(HttpHeaders.ACCEPT_RANGES, value),
                        () -> responseHeaders.set(HttpHeaders.ACCEPT_RANGES, "bytes")
                );

        // Chromecast & DLNA TV compatibility headers (no JWT required; auth is embedded in signed URL)
        responseHeaders.set(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, "*");
        responseHeaders.set(
                HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS,
                "Content-Length, Content-Range, Accept-Ranges, Content-Type"
        );
        responseHeaders.set(HttpHeaders.CACHE_CONTROL, "private, max-age=1800");
        responseHeaders.set("transferMode.dlna.org", "Streaming");
        responseHeaders.set("contentFeatures.dlna.org", DLNA_CONTENT_FEATURES);

        if (headOnly) {
            try (InputStream ignored = upstream.body()) {
                // Close upstream stream immediately for HEAD probes
            } catch (IOException ignored) {
                // Best-effort close
            }
            return ResponseEntity.status(upstream.statusCode())
                    .headers(responseHeaders)
                    .build();
        }

        StreamingResponseBody body = outputStream -> {
            try (InputStream inputStream = upstream.body()) {
                inputStream.transferTo(outputStream);
            }
        };

        return ResponseEntity.status(upstream.statusCode())
                .headers(responseHeaders)
                .body(body);
    }
}
