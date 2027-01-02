package com.sonus.core.controller;

import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportJobResponse;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportStartResponse;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.PlaylistImportService;
import com.sonus.core.service.PlaylistImportService.ExportedPlaylistFile;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/playlists")
public class PlaylistImportController {

    private final PlaylistImportService playlistImportService;

    public PlaylistImportController(PlaylistImportService playlistImportService) {
        this.playlistImportService = playlistImportService;
    }

    @PostMapping(value = "/import", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<ImportStartResponse> startPlaylistImport(
            @AuthenticationPrincipal SonusUserDetails principal,
            @RequestPart("file") MultipartFile file,
            @RequestParam(value = "playlistName", required = false) String playlistName,
            @RequestParam(value = "targetPlaylistId", required = false) UUID targetPlaylistId,
            @RequestParam(value = "includeSoundCloudFallback", defaultValue = "false") boolean includeSoundCloudFallback
    ) {
        ImportStartResponse response = playlistImportService.startImport(
                principal.getUserId(),
                file,
                playlistName,
                targetPlaylistId,
                includeSoundCloudFallback
        );
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(response);
    }

    @GetMapping("/import")
    public ResponseEntity<List<ImportJobResponse>> listRecentImports(
            @AuthenticationPrincipal SonusUserDetails principal
    ) {
        return ResponseEntity.ok(playlistImportService.listUserImports(principal.getUserId()));
    }

    @GetMapping("/import/{jobId}")
    public ResponseEntity<ImportJobResponse> getImportJob(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID jobId
    ) {
        return ResponseEntity.ok(playlistImportService.getImportJob(principal.getUserId(), jobId));
    }

    @GetMapping("/{playlistId}/export")
    public ResponseEntity<byte[]> exportPlaylist(
            @AuthenticationPrincipal SonusUserDetails principal,
            @PathVariable UUID playlistId,
            @RequestParam(value = "format", defaultValue = "json") String format
    ) {
        ExportedPlaylistFile exported = playlistImportService.exportPlaylist(
                principal.getUserId(),
                playlistId,
                format
        );
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType(exported.contentType()));
        headers.setContentDisposition(ContentDisposition.attachment().filename(exported.fileName()).build());
        return ResponseEntity.ok().headers(headers).body(exported.content());
    }
}
