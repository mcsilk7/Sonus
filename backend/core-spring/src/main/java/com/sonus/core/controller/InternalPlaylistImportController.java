package com.sonus.core.controller;

import com.sonus.core.config.SonusProperties;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportCompleteCallbackRequest;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportJobResponse;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportProgressCallbackRequest;
import com.sonus.core.exception.UnauthorizedException;
import com.sonus.core.service.PlaylistImportService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Internal callbacks invoked exclusively by the FastAPI worker to report
 * playlist import progress and finalize playlist creation/updates.
 * Secured with constant-time verification of {@code X-Internal-Api-Key}.
 */
@RestController
@RequestMapping("/internal/v1/playlists/import")
public class InternalPlaylistImportController {

    public static final String INTERNAL_API_KEY_HEADER = "X-Internal-Api-Key";

    private final PlaylistImportService playlistImportService;
    private final SonusProperties sonusProperties;

    public InternalPlaylistImportController(
            PlaylistImportService playlistImportService,
            SonusProperties sonusProperties
    ) {
        this.playlistImportService = playlistImportService;
        this.sonusProperties = sonusProperties;
    }

    @PostMapping("/{jobId}/progress")
    public ResponseEntity<ImportJobResponse> reportProgress(
            @RequestHeader(value = INTERNAL_API_KEY_HEADER, required = false) String apiKey,
            @PathVariable UUID jobId,
            @RequestBody ImportProgressCallbackRequest request
    ) {
        verifyInternalApiKey(apiKey);
        return ResponseEntity.ok(playlistImportService.reportProgress(jobId, request));
    }

    @PostMapping("/{jobId}/complete")
    public ResponseEntity<ImportJobResponse> completeImport(
            @RequestHeader(value = INTERNAL_API_KEY_HEADER, required = false) String apiKey,
            @PathVariable UUID jobId,
            @RequestBody ImportCompleteCallbackRequest request
    ) {
        verifyInternalApiKey(apiKey);
        return ResponseEntity.ok(playlistImportService.completeImport(jobId, request));
    }

    private void verifyInternalApiKey(String providedKey) {
        String expected = sonusProperties.mediaService() != null
                ? sonusProperties.mediaService().internalApiKey()
                : null;
        if (expected == null || expected.isBlank() || providedKey == null || providedKey.isBlank()) {
            throw new UnauthorizedException("Invalid internal API key");
        }
        boolean matches = MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8),
                providedKey.getBytes(StandardCharsets.UTF_8)
        );
        if (!matches) {
            throw new UnauthorizedException("Invalid internal API key");
        }
    }
}
