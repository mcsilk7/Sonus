package com.sonus.core.dto.playlist;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.sonus.core.domain.enums.SourceProvider;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class PlaylistImportDtos {

    private PlaylistImportDtos() {
    }

    public enum ImportJobStatus {
        QUEUED,
        PROCESSING,
        COMPLETED,
        FAILED
    }

    public enum UnmatchedReason {
        NOT_FOUND,
        LOW_CONFIDENCE,
        ERROR
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ParsedTrackEntry(
            int index,
            String title,
            String artist,
            String album,
            Integer durationMs
    ) {}

    public record ParsedPlaylistFile(
            String suggestedName,
            List<ParsedTrackEntry> tracks
    ) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record UnmatchedTrackDto(
            int index,
            String title,
            String artist,
            String album,
            UnmatchedReason reason
    ) {}

    public record ImportStartResponse(
            UUID jobId,
            int totalTracks,
            ImportJobStatus status,
            String playlistName,
            UUID targetPlaylistId
    ) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ImportJobResponse(
            UUID jobId,
            ImportJobStatus status,
            int processedCount,
            int totalCount,
            int matchedCount,
            int unmatchedCount,
            UUID playlistId,
            String playlistName,
            String sourceFileName,
            boolean includeSoundCloudFallback,
            List<UnmatchedTrackDto> unmatchedTracks,
            String errorMessage,
            Instant createdAt,
            Instant updatedAt
    ) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ImportProgressCallbackRequest(
            int processedCount,
            int matchedCount,
            int unmatchedCount
    ) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record MatchedTrackCallbackDto(
            int index,
            UUID trackId,
            SourceProvider sourceProvider,
            String externalId,
            String title,
            String artist,
            String album,
            Integer durationMs,
            String coverUrl,
            String sourceUrl
    ) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ImportCompleteCallbackRequest(
            ImportJobStatus status,
            List<MatchedTrackCallbackDto> matchedTracks,
            List<UnmatchedTrackDto> unmatchedTracks,
            String errorMessage
    ) {}

    public record ExportedPlaylistJson(
            String name,
            String description,
            Instant exportedAt,
            List<ExportedTrackJson> tracks
    ) {}

    public record ExportedTrackJson(
            String title,
            String artist,
            String album,
            Integer durationMs
    ) {}
}
