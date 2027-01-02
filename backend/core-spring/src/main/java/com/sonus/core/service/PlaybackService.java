package com.sonus.core.service;

import com.sonus.core.client.MediaEngineClient;
import com.sonus.core.client.dto.FastApiPresignResponseDto;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.enums.SourceProvider;
import com.sonus.core.dto.playback.DownloadResponse;
import com.sonus.core.dto.playback.PlaybackMode;
import com.sonus.core.dto.playback.PlaybackResponse;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.security.JwtService;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpResponse;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

@Service
public class PlaybackService {

    private final TrackRepository trackRepository;
    private final MediaEngineClient mediaEngineClient;
    private final JwtService jwtService;

    public PlaybackService(
            TrackRepository trackRepository,
            MediaEngineClient mediaEngineClient,
            JwtService jwtService
    ) {
        this.trackRepository = trackRepository;
        this.mediaEngineClient = mediaEngineClient;
        this.jwtService = jwtService;
    }

    @Transactional(readOnly = true)
    public PlaybackResponse resolvePlayback(UUID userId, UUID trackId) {
        Track track = trackRepository.findById(trackId)
                .orElseThrow(() -> new ResourceNotFoundException("Track not found: " + trackId));

        if (shouldUsePresignedUrl(track)) {
            FastApiPresignResponseDto presigned = mediaEngineClient.getPresignedUrl(trackId);
            return new PlaybackResponse(
                    trackId,
                    PlaybackMode.PRESIGNED_URL,
                    presigned.presignedUrl(),
                    normalizeAudioMimeType(
                            presigned.mimeType() != null ? presigned.mimeType() : track.getMimeType()
                    ),
                    true,
                    presigned.expiresInSeconds()
            );
        }

        String streamToken = jwtService.generateStreamToken(userId, trackId);
        String streamUrl = "/api/v1/tracks/" + trackId + "/stream?streamToken=" + streamToken;
        return new PlaybackResponse(
                trackId,
                PlaybackMode.PROXY_STREAM,
                streamUrl,
                normalizeAudioMimeType(track.getMimeType()),
                false,
                (int) (JwtService.STREAM_TOKEN_EXPIRATION_MS / 1000L)
        );
    }

    @Transactional(readOnly = true)
    public DownloadResponse resolveDownload(UUID userId, UUID trackId) {
        Track track = trackRepository.findById(trackId)
                .orElseThrow(() -> new ResourceNotFoundException("Track not found: " + trackId));

        if (shouldUsePresignedUrl(track)) {
            FastApiPresignResponseDto presigned = mediaEngineClient.getPresignedUrl(trackId);
            String resolvedMime = normalizeAudioMimeType(
                    presigned.mimeType() != null ? presigned.mimeType() : track.getMimeType()
            );
            return new DownloadResponse(
                    trackId,
                    PlaybackMode.PRESIGNED_URL,
                    presigned.presignedUrl(),
                    track.getFileSizeBytes(),
                    resolvedMime,
                    track.getCoverUrl(),
                    buildSuggestedFileName(trackId, resolvedMime),
                    true,
                    presigned.expiresInSeconds()
            );
        }

        String streamToken = jwtService.generateStreamToken(userId, trackId);
        String downloadUrl = "/api/v1/tracks/" + trackId + "/stream?streamToken=" + streamToken;
        String resolvedMime = normalizeAudioMimeType(track.getMimeType());
        return new DownloadResponse(
                trackId,
                PlaybackMode.PROXY_STREAM,
                downloadUrl,
                track.getFileSizeBytes(),
                resolvedMime,
                track.getCoverUrl(),
                buildSuggestedFileName(trackId, resolvedMime),
                false,
                (int) (JwtService.STREAM_TOKEN_EXPIRATION_MS / 1000L)
        );
    }

    public ResponseEntity<StreamingResponseBody> streamTrack(UUID trackId, String rangeHeader) {
        Track track = trackRepository.findById(trackId)
                .orElseThrow(() -> new ResourceNotFoundException("Track not found: " + trackId));

        if (shouldUsePresignedUrl(track)) {
            FastApiPresignResponseDto presigned = mediaEngineClient.getPresignedUrl(trackId);
            return ResponseEntity.status(HttpStatus.FOUND)
                    .location(URI.create(presigned.presignedUrl()))
                    .build();
        }

        HttpResponse<InputStream> upstream = mediaEngineClient.openStream(trackId, rangeHeader);
        HttpHeaders responseHeaders = new HttpHeaders();

        String upstreamContentType = upstream.headers().firstValue(HttpHeaders.CONTENT_TYPE).orElse(null);
        String resolvedContentType = normalizeAudioMimeType(
                isValidAudioMimeType(upstreamContentType) ? upstreamContentType : track.getMimeType()
        );
        responseHeaders.set(HttpHeaders.CONTENT_TYPE, resolvedContentType);
        upstream.headers().firstValue(HttpHeaders.CONTENT_LENGTH)
                .ifPresent(value -> responseHeaders.set(HttpHeaders.CONTENT_LENGTH, value));
        upstream.headers().firstValue(HttpHeaders.CONTENT_RANGE)
                .ifPresent(value -> responseHeaders.set(HttpHeaders.CONTENT_RANGE, value));
        upstream.headers().firstValue(HttpHeaders.ACCEPT_RANGES)
                .ifPresentOrElse(
                        value -> responseHeaders.set(HttpHeaders.ACCEPT_RANGES, value),
                        () -> responseHeaders.set(HttpHeaders.ACCEPT_RANGES, "bytes")
                );

        StreamingResponseBody body = outputStream -> {
            try (InputStream inputStream = upstream.body()) {
                inputStream.transferTo(outputStream);
            }
        };

        return ResponseEntity.status(upstream.statusCode())
                .headers(responseHeaders)
                .body(body);
    }

    private static boolean shouldUsePresignedUrl(Track track) {
        return track.getSourceProvider() == SourceProvider.LOCAL
                || (track.isCached() && track.getStorageKey() != null && !track.getStorageKey().isBlank());
    }

    private static boolean isValidAudioMimeType(String mimeType) {
        if (mimeType == null || mimeType.isBlank()) {
            return false;
        }
        String base = mimeType.split(";", 2)[0].trim().toLowerCase();
        if (base.isBlank()
                || base.equals("application/octet-stream")
                || base.equals("binary/octet-stream")
                || base.contains("mpegurl")
                || base.startsWith("text/")
                || base.startsWith("application/json")
                || base.startsWith("application/xml")) {
            return false;
        }
        return base.startsWith("audio/");
    }

    private static String normalizeAudioMimeType(String mimeType) {
        if (isValidAudioMimeType(mimeType)) {
            String base = mimeType.split(";", 2)[0].trim().toLowerCase();
            if (base.equals("audio/mp3")) {
                return "audio/mpeg";
            }
            if (base.equals("audio/x-m4a")) {
                return "audio/mp4";
            }
            if (base.equals("audio/opus")) {
                return "audio/ogg";
            }
            return base;
        }
        return "audio/mpeg";
    }

    private static String buildSuggestedFileName(UUID trackId, String mimeType) {
        return trackId + "." + extensionForMimeType(mimeType);
    }

    private static String extensionForMimeType(String mimeType) {
        if (mimeType == null || mimeType.isBlank()) {
            return "mp3";
        }
        String lower = mimeType.toLowerCase();
        if (lower.contains("webm")) {
            return "webm";
        }
        if (lower.contains("mp4") || lower.contains("m4a") || lower.contains("aac")) {
            return "m4a";
        }
        if (lower.contains("ogg") || lower.contains("opus")) {
            return "ogg";
        }
        if (lower.contains("flac")) {
            return "flac";
        }
        if (lower.contains("wav")) {
            return "wav";
        }
        return "mp3";
    }
}
