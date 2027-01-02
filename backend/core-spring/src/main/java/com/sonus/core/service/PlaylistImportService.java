package com.sonus.core.service;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sonus.core.config.SonusProperties;
import com.sonus.core.domain.entity.Playlist;
import com.sonus.core.domain.entity.PlaylistTrack;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.entity.User;
import com.sonus.core.dto.playlist.PlaylistDetailResponse;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ExportedPlaylistJson;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ExportedTrackJson;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportCompleteCallbackRequest;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportJobResponse;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportJobStatus;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportProgressCallbackRequest;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportStartResponse;
import com.sonus.core.dto.playlist.PlaylistImportDtos.MatchedTrackCallbackDto;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedPlaylistFile;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedTrackEntry;
import com.sonus.core.dto.playlist.PlaylistImportDtos.UnmatchedTrackDto;
import com.sonus.core.dto.playlist.PlaylistTrackItemResponse;
import com.sonus.core.dto.track.TrackResponse;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.exception.ForbiddenException;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.PlaylistRepository;
import com.sonus.core.repository.PlaylistTrackRepository;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.repository.UserRepository;
import com.sonus.core.service.playlistimport.PlaylistFileParser;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.connection.stream.RecordId;
import org.springframework.data.redis.connection.stream.StreamRecords;
import org.springframework.data.redis.connection.stream.StringRecord;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

/**
 * Orchestrates asynchronous playlist file imports via Redis + Redis Streams
 * and handles worker progress/completion callbacks and playlist exports.
 *
 * Redis key layout:
 * - Job state:         {@code sonus:import:{jobId}} (JSON, TTL 24h)
 * - Parsed tracks:     {@code sonus:import:{jobId}:tracks} (JSON array, TTL 24h, cleaned on completion)
 * - User job history:  {@code sonus:import:user:{userId}} (ZSET scored by createdAtEpochMs, TTL 24h)
 * - Import job stream: {@code sonus:playlist-imports} (Redis Stream)
 */
@Service
public class PlaylistImportService {

    private static final Logger log = LoggerFactory.getLogger(PlaylistImportService.class);

    public static final String EVENT_TYPE_PLAYLIST_IMPORT = "PLAYLIST_IMPORT";
    public static final String STOMP_DEST_IMPORTS = "/queue/imports";
    private static final int MAX_RECENT_JOBS_PER_USER = 25;

    private final StringRedisTemplate redisTemplate;
    private final ObjectMapper objectMapper;
    private final PlaylistFileParser playlistFileParser;
    private final PlaylistService playlistService;
    private final PlaylistRepository playlistRepository;
    private final PlaylistTrackRepository playlistTrackRepository;
    private final TrackRepository trackRepository;
    private final UserRepository userRepository;
    private final SimpMessagingTemplate messagingTemplate;
    private final SonusProperties sonusProperties;

    public PlaylistImportService(
            StringRedisTemplate redisTemplate,
            ObjectMapper objectMapper,
            PlaylistFileParser playlistFileParser,
            PlaylistService playlistService,
            PlaylistRepository playlistRepository,
            PlaylistTrackRepository playlistTrackRepository,
            TrackRepository trackRepository,
            UserRepository userRepository,
            SimpMessagingTemplate messagingTemplate,
            SonusProperties sonusProperties
    ) {
        this.redisTemplate = redisTemplate;
        this.objectMapper = objectMapper;
        this.playlistFileParser = playlistFileParser;
        this.playlistService = playlistService;
        this.playlistRepository = playlistRepository;
        this.playlistTrackRepository = playlistTrackRepository;
        this.trackRepository = trackRepository;
        this.userRepository = userRepository;
        this.messagingTemplate = messagingTemplate;
        this.sonusProperties = sonusProperties;
    }

    public ImportStartResponse startImport(
            UUID userId,
            MultipartFile file,
            String requestedPlaylistName,
            UUID targetPlaylistId,
            boolean includeSoundCloudFallback
    ) {
        if (file == null || file.isEmpty()) {
            throw new BadRequestException("Playlist file is required and cannot be empty");
        }

        SonusProperties.PlaylistImport importConfig = sonusProperties.effectivePlaylistImport();
        long maxFileBytes = importConfig.effectiveMaxFileSizeBytes();
        if (file.getSize() > maxFileBytes) {
            throw new BadRequestException(
                    "File size exceeds the maximum allowed limit of " + formatSizeMb(maxFileBytes)
            );
        }

        byte[] rawBytes;
        try {
            rawBytes = file.getBytes();
        } catch (IOException ex) {
            throw new BadRequestException("Failed to read uploaded playlist file");
        }
        if (rawBytes.length == 0) {
            throw new BadRequestException("Uploaded playlist file is empty");
        }
        if (rawBytes.length > maxFileBytes) {
            throw new BadRequestException(
                    "File size exceeds the maximum allowed limit of " + formatSizeMb(maxFileBytes)
            );
        }

        String originalFileName = file.getOriginalFilename();
        String safeFileName = playlistFileParser.sanitizeDisplayFileName(originalFileName);

        // Validate target playlist ownership BEFORE parsing/enqueueing
        Playlist targetPlaylist = null;
        if (targetPlaylistId != null) {
            targetPlaylist = playlistRepository.findWithUserById(targetPlaylistId)
                    .orElseThrow(() -> new ResourceNotFoundException("Target playlist not found: " + targetPlaylistId));
            if (!targetPlaylist.getUser().getId().equals(userId)) {
                throw new ForbiddenException("Only the playlist owner can import tracks into this playlist");
            }
        }

        ParsedPlaylistFile parsed = playlistFileParser.parse(originalFileName, rawBytes);
        List<ParsedTrackEntry> tracks = parsed.tracks();
        if (tracks == null || tracks.isEmpty()) {
            throw new BadRequestException("No valid tracks were found in the uploaded playlist file");
        }

        int maxTracks = importConfig.effectiveMaxTracks();
        if (tracks.size() > maxTracks) {
            throw new BadRequestException(
                    "Playlist contains " + tracks.size() + " tracks, which exceeds the limit of " + maxTracks + " tracks per import"
            );
        }

        String effectivePlaylistName = resolvePlaylistName(
                targetPlaylist,
                requestedPlaylistName,
                parsed.suggestedName(),
                originalFileName
        );

        UUID jobId = UUID.randomUUID();
        Instant now = Instant.now();
        Duration jobTtl = Duration.ofHours(importConfig.effectiveJobTtlHours());

        StoredImportJob job = new StoredImportJob(
                jobId,
                userId,
                ImportJobStatus.QUEUED,
                0,
                tracks.size(),
                0,
                0,
                targetPlaylistId,
                targetPlaylistId,
                effectivePlaylistName,
                safeFileName,
                includeSoundCloudFallback,
                List.of(),
                null,
                now,
                now
        );

        saveJob(job, jobTtl);
        saveTracksPayload(jobId, tracks, jobTtl);
        indexUserJob(userId, jobId, now, jobTtl);
        publishImportStreamEvent(job);

        notifyUserViaStomp(job);

        log.info(
                "Queued playlist import jobId={} userId={} tracks={} targetPlaylistId={} scFallback={}",
                jobId,
                userId,
                tracks.size(),
                targetPlaylistId,
                includeSoundCloudFallback
        );

        return new ImportStartResponse(
                jobId,
                tracks.size(),
                ImportJobStatus.QUEUED,
                effectivePlaylistName,
                targetPlaylistId
        );
    }

    public ImportJobResponse getImportJob(UUID userId, UUID jobId) {
        StoredImportJob job = loadJob(jobId)
                .orElseThrow(() -> new ResourceNotFoundException("Import job not found: " + jobId));
        if (!job.userId().equals(userId)) {
            throw new ForbiddenException("You do not have access to this import job");
        }
        return job.toResponse();
    }

    public List<ImportJobResponse> listUserImports(UUID userId) {
        String indexKey = userIndexKey(userId);
        Set<String> rawIds = redisTemplate.opsForZSet().reverseRange(indexKey, 0, MAX_RECENT_JOBS_PER_USER - 1);
        if (rawIds == null || rawIds.isEmpty()) {
            return List.of();
        }

        List<ImportJobResponse> result = new ArrayList<>();
        List<String> expiredMembers = new ArrayList<>();

        for (String rawId : rawIds) {
            UUID jobId;
            try {
                jobId = UUID.fromString(rawId);
            } catch (IllegalArgumentException ex) {
                expiredMembers.add(rawId);
                continue;
            }
            Optional<StoredImportJob> jobOpt = loadJob(jobId);
            if (jobOpt.isEmpty()) {
                expiredMembers.add(rawId);
                continue;
            }
            StoredImportJob job = jobOpt.get();
            if (job.userId().equals(userId)) {
                result.add(job.toResponse());
            }
        }

        if (!expiredMembers.isEmpty()) {
            redisTemplate.opsForZSet().remove(indexKey, expiredMembers.toArray());
        }

        return result;
    }

    public ImportJobResponse reportProgress(UUID jobId, ImportProgressCallbackRequest request) {
        StoredImportJob existing = loadJob(jobId)
                .orElseThrow(() -> new ResourceNotFoundException("Import job not found: " + jobId));

        if (existing.status() == ImportJobStatus.COMPLETED || existing.status() == ImportJobStatus.FAILED) {
            return existing.toResponse();
        }

        int processed = Math.max(0, Math.min(request.processedCount(), existing.totalCount()));
        int matched = Math.max(0, Math.min(request.matchedCount(), existing.totalCount()));
        int unmatched = Math.max(0, Math.min(request.unmatchedCount(), existing.totalCount()));

        StoredImportJob updated = new StoredImportJob(
                existing.jobId(),
                existing.userId(),
                ImportJobStatus.PROCESSING,
                processed,
                existing.totalCount(),
                matched,
                unmatched,
                existing.playlistId(),
                existing.targetPlaylistId(),
                existing.playlistName(),
                existing.sourceFileName(),
                existing.includeSoundCloudFallback(),
                existing.unmatchedTracks(),
                null,
                existing.createdAt(),
                Instant.now()
        );

        Duration jobTtl = Duration.ofHours(sonusProperties.effectivePlaylistImport().effectiveJobTtlHours());
        saveJob(updated, jobTtl);
        notifyUserViaStomp(updated);
        return updated.toResponse();
    }

    @Transactional
    public ImportJobResponse completeImport(UUID jobId, ImportCompleteCallbackRequest request) {
        StoredImportJob existing = loadJob(jobId)
                .orElseThrow(() -> new ResourceNotFoundException("Import job not found: " + jobId));

        if (existing.status() == ImportJobStatus.COMPLETED || existing.status() == ImportJobStatus.FAILED) {
            return existing.toResponse();
        }

        Duration jobTtl = Duration.ofHours(sonusProperties.effectivePlaylistImport().effectiveJobTtlHours());
        List<UnmatchedTrackDto> safeUnmatched = request.unmatchedTracks() != null
                ? List.copyOf(request.unmatchedTracks())
                : List.of();

        if (request.status() == ImportJobStatus.FAILED) {
            StoredImportJob failed = new StoredImportJob(
                    existing.jobId(),
                    existing.userId(),
                    ImportJobStatus.FAILED,
                    existing.processedCount(),
                    existing.totalCount(),
                    existing.matchedCount(),
                    safeUnmatched.size(),
                    existing.playlistId(),
                    existing.targetPlaylistId(),
                    existing.playlistName(),
                    existing.sourceFileName(),
                    existing.includeSoundCloudFallback(),
                    safeUnmatched,
                    request.errorMessage() != null && !request.errorMessage().isBlank()
                            ? request.errorMessage().trim()
                            : "Playlist import failed",
                    existing.createdAt(),
                    Instant.now()
            );
            saveJob(failed, jobTtl);
            redisTemplate.delete(tracksKey(jobId));
            notifyUserViaStomp(failed);
            return failed.toResponse();
        }

        Playlist playlist;
        if (existing.targetPlaylistId() != null) {
            Optional<Playlist> targetOpt = playlistRepository.findWithUserById(existing.targetPlaylistId());
            if (targetOpt.isEmpty() || !targetOpt.get().getUser().getId().equals(existing.userId())) {
                StoredImportJob failed = new StoredImportJob(
                        existing.jobId(),
                        existing.userId(),
                        ImportJobStatus.FAILED,
                        existing.totalCount(),
                        existing.totalCount(),
                        0,
                        safeUnmatched.size(),
                        null,
                        existing.targetPlaylistId(),
                        existing.playlistName(),
                        existing.sourceFileName(),
                        existing.includeSoundCloudFallback(),
                        safeUnmatched,
                        "Target playlist no longer exists or access was revoked",
                        existing.createdAt(),
                        Instant.now()
                );
                saveJob(failed, jobTtl);
                redisTemplate.delete(tracksKey(jobId));
                notifyUserViaStomp(failed);
                return failed.toResponse();
            }
            playlist = targetOpt.get();
        } else {
            User owner = userRepository.findById(existing.userId())
                    .orElseThrow(() -> new ResourceNotFoundException("User not found: " + existing.userId()));
            String description = "Imported from " + existing.sourceFileName();
            playlist = playlistRepository.save(new Playlist(owner, existing.playlistName(), description, null, false));
        }

        List<PlaylistTrack> existingEntries = playlistTrackRepository
                .findByPlaylistIdWithTrackOrderByPositionAsc(playlist.getId());
        Set<UUID> existingTrackIds = existingEntries.stream()
                .map(pt -> pt.getTrack().getId())
                .collect(Collectors.toCollection(HashSet::new));
        int nextPosition = existingEntries.stream()
                .mapToInt(PlaylistTrack::getPosition)
                .max()
                .orElse(-1) + 1;

        List<MatchedTrackCallbackDto> orderedMatches = new ArrayList<>(
                request.matchedTracks() != null ? request.matchedTracks() : List.of()
        );
        orderedMatches.sort(Comparator.comparingInt(MatchedTrackCallbackDto::index));

        Map<String, Track> batchTrackCache = new HashMap<>();
        List<PlaylistTrack> newEntries = new ArrayList<>();
        int matchedCount = 0;

        for (MatchedTrackCallbackDto match : orderedMatches) {
            Track resolved = resolveOrUpsertTrack(match, batchTrackCache);
            if (resolved == null) {
                continue;
            }
            matchedCount++;
            if (existingTrackIds.add(resolved.getId())) {
                newEntries.add(new PlaylistTrack(playlist, resolved, nextPosition++));
            }
        }

        if (!newEntries.isEmpty()) {
            playlistTrackRepository.saveAll(newEntries);
        }

        StoredImportJob completed = new StoredImportJob(
                existing.jobId(),
                existing.userId(),
                ImportJobStatus.COMPLETED,
                existing.totalCount(),
                existing.totalCount(),
                matchedCount,
                safeUnmatched.size(),
                playlist.getId(),
                existing.targetPlaylistId(),
                playlist.getName(),
                existing.sourceFileName(),
                existing.includeSoundCloudFallback(),
                safeUnmatched,
                null,
                existing.createdAt(),
                Instant.now()
        );

        saveJob(completed, jobTtl);
        redisTemplate.delete(tracksKey(jobId));
        notifyUserViaStomp(completed);

        log.info(
                "Completed playlist import jobId={} playlistId={} matched={} added={} unmatched={}",
                jobId,
                playlist.getId(),
                matchedCount,
                newEntries.size(),
                safeUnmatched.size()
        );

        return completed.toResponse();
    }

    @Transactional(readOnly = true)
    public ExportedPlaylistFile exportPlaylist(UUID userId, UUID playlistId, String rawFormat) {
        String format = (rawFormat == null || rawFormat.isBlank())
                ? "json"
                : rawFormat.trim().toLowerCase(Locale.ROOT);

        PlaylistDetailResponse detail = playlistService.getPlaylistDetail(userId, playlistId);
        String safeBase = sanitizeExportFileBase(detail.name());

        if ("json".equals(format)) {
            List<ExportedTrackJson> exportedTracks = detail.tracks().stream()
                    .map(PlaylistTrackItemResponse::track)
                    .map(t -> new ExportedTrackJson(t.title(), t.artist(), t.album(), t.durationMs()))
                    .toList();
            ExportedPlaylistJson payload = new ExportedPlaylistJson(
                    detail.name(),
                    detail.description(),
                    Instant.now(),
                    exportedTracks
            );
            try {
                byte[] jsonBytes = objectMapper.writerWithDefaultPrettyPrinter().writeValueAsBytes(payload);
                return new ExportedPlaylistFile(
                        safeBase + ".json",
                        "application/json; charset=UTF-8",
                        jsonBytes
                );
            } catch (JsonProcessingException ex) {
                throw new IllegalStateException("Failed to serialize playlist export JSON", ex);
            }
        }

        if ("m3u".equals(format) || "m3u8".equals(format)) {
            StringBuilder sb = new StringBuilder();
            sb.append("#EXTM3U\n");
            if (detail.name() != null && !detail.name().isBlank()) {
                sb.append("#PLAYLIST:").append(stripNewlines(detail.name())).append('\n');
            }
            for (PlaylistTrackItemResponse item : detail.tracks()) {
                TrackResponse track = item.track();
                long seconds = (track.durationMs() != null && track.durationMs() > 0)
                        ? Math.round(track.durationMs() / 1000.0)
                        : -1L;
                String artist = stripNewlines(track.artist() != null ? track.artist() : "");
                String title = stripNewlines(track.title() != null ? track.title() : "");
                String display = artist.isBlank() ? title : artist + " - " + title;
                sb.append("#EXTINF:").append(seconds).append(',').append(display).append('\n');
                sb.append(sanitizeM3uPathSegment(display)).append(".mp3\n");
            }
            return new ExportedPlaylistFile(
                    safeBase + ".m3u8",
                    "audio/x-mpegurl; charset=UTF-8",
                    sb.toString().getBytes(StandardCharsets.UTF_8)
            );
        }

        throw new BadRequestException("Unsupported export format '" + rawFormat + "'. Allowed formats: json, m3u");
    }

    private Track resolveOrUpsertTrack(MatchedTrackCallbackDto match, Map<String, Track> batchCache) {
        if (match == null) {
            return null;
        }
        if (match.trackId() != null) {
            Optional<Track> byId = trackRepository.findById(match.trackId());
            if (byId.isPresent()) {
                return byId.get();
            }
        }
        if (match.sourceProvider() == null || match.externalId() == null || match.externalId().isBlank()) {
            return null;
        }

        String externalId = match.externalId().trim();
        String cacheKey = match.sourceProvider().name() + ":" + externalId;
        Track cached = batchCache.get(cacheKey);
        if (cached != null) {
            return cached;
        }

        Track track = trackRepository
                .findBySourceProviderAndExternalId(match.sourceProvider(), externalId)
                .map(existing -> {
                    if (match.coverUrl() != null && !match.coverUrl().isBlank()
                            && (existing.getCoverUrl() == null || existing.getCoverUrl().isBlank())) {
                        existing.setCoverUrl(match.coverUrl().trim());
                    }
                    if (match.album() != null && !match.album().isBlank()
                            && (existing.getAlbum() == null || existing.getAlbum().isBlank())) {
                        existing.setAlbum(match.album().trim());
                    }
                    return existing;
                })
                .orElseGet(() -> {
                    String title = (match.title() != null && !match.title().isBlank())
                            ? match.title().trim()
                            : "Unknown Track";
                    String artist = (match.artist() != null && !match.artist().isBlank())
                            ? match.artist().trim()
                            : "Unknown Artist";
                    String album = (match.album() != null && !match.album().isBlank())
                            ? match.album().trim()
                            : null;
                    Integer durationMs = (match.durationMs() != null && match.durationMs() >= 0)
                            ? match.durationMs()
                            : 0;
                    String coverUrl = (match.coverUrl() != null && !match.coverUrl().isBlank())
                            ? match.coverUrl().trim()
                            : null;
                    String sourceUrl = (match.sourceUrl() != null && !match.sourceUrl().isBlank())
                            ? match.sourceUrl().trim()
                            : null;
                    return trackRepository.save(new Track(
                            match.sourceProvider(),
                            externalId,
                            title,
                            artist,
                            album,
                            durationMs,
                            coverUrl,
                            sourceUrl
                    ));
                });

        batchCache.put(cacheKey, track);
        return track;
    }

    private String resolvePlaylistName(
            Playlist targetPlaylist,
            String requestedName,
            String suggestedFromFile,
            String originalFileName
    ) {
        if (targetPlaylist != null) {
            return targetPlaylist.getName();
        }
        if (requestedName != null && !requestedName.isBlank()) {
            String trimmed = requestedName.trim();
            return trimmed.length() <= 255 ? trimmed : trimmed.substring(0, 255);
        }
        if (suggestedFromFile != null && !suggestedFromFile.isBlank()) {
            String trimmed = suggestedFromFile.trim();
            return trimmed.length() <= 255 ? trimmed : trimmed.substring(0, 255);
        }
        return playlistFileParser.derivePlaylistNameFromFileName(originalFileName);
    }

    private void saveJob(StoredImportJob job, Duration ttl) {
        try {
            String json = objectMapper.writeValueAsString(job);
            redisTemplate.opsForValue().set(jobKey(job.jobId()), json, ttl);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Failed to serialize import job state", ex);
        }
    }

    private void saveTracksPayload(UUID jobId, List<ParsedTrackEntry> tracks, Duration ttl) {
        try {
            String json = objectMapper.writeValueAsString(tracks);
            redisTemplate.opsForValue().set(tracksKey(jobId), json, ttl);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Failed to serialize parsed tracks payload", ex);
        }
    }

    private void indexUserJob(UUID userId, UUID jobId, Instant createdAt, Duration ttl) {
        String key = userIndexKey(userId);
        redisTemplate.opsForZSet().add(key, jobId.toString(), (double) createdAt.toEpochMilli());
        redisTemplate.opsForZSet().removeRange(key, 0, -(MAX_RECENT_JOBS_PER_USER + 1L));
        redisTemplate.expire(key, ttl);
    }

    private void publishImportStreamEvent(StoredImportJob job) {
        String streamKey = sonusProperties.redis().effectivePlaylistImportsStream();
        Map<String, String> payload = new LinkedHashMap<>();
        payload.put("eventType", EVENT_TYPE_PLAYLIST_IMPORT);
        payload.put("jobId", job.jobId().toString());
        payload.put("userId", job.userId().toString());
        payload.put("playlistName", job.playlistName());
        payload.put("targetPlaylistId", job.targetPlaylistId() != null ? job.targetPlaylistId().toString() : "");
        payload.put("includeSoundCloudFallback", Boolean.toString(job.includeSoundCloudFallback()));
        payload.put("totalCount", Integer.toString(job.totalCount()));
        payload.put("createdAt", job.createdAt().toString());

        StringRecord record = StreamRecords.string(payload).withStreamKey(streamKey);
        RecordId recordId = redisTemplate.opsForStream().add(record);
        log.debug("Published PLAYLIST_IMPORT jobId={} to stream {} with recordId={}", job.jobId(), streamKey, recordId);
    }

    private Optional<StoredImportJob> loadJob(UUID jobId) {
        String raw = redisTemplate.opsForValue().get(jobKey(jobId));
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        try {
            return Optional.of(objectMapper.readValue(raw, StoredImportJob.class));
        } catch (JsonProcessingException ex) {
            log.warn("Failed to deserialize import job {} from Redis: {}", jobId, ex.getMessage());
            return Optional.empty();
        }
    }

    private void notifyUserViaStomp(StoredImportJob job) {
        if (messagingTemplate == null) {
            return;
        }
        try {
            messagingTemplate.convertAndSendToUser(
                    job.userId().toString(),
                    STOMP_DEST_IMPORTS,
                    job.toResponse()
            );
        } catch (RuntimeException ex) {
            log.debug("Skipping STOMP notification for import job {}: {}", job.jobId(), ex.getMessage());
        }
    }

    private static String formatSizeMb(long bytes) {
        long mb = Math.max(1L, bytes / (1024L * 1024L));
        return mb + " MB";
    }

    private static String sanitizeExportFileBase(String name) {
        if (name == null || name.isBlank()) {
            return "sonus-playlist";
        }
        String sanitized = name.trim()
                .replaceAll("[^a-zA-Z0-9._ -]", "_")
                .replaceAll("\\s+", "_")
                .replaceAll("_+", "_")
                .replaceAll("^[._]+|[._]+$", "");
        if (sanitized.isEmpty()) {
            return "sonus-playlist";
        }
        return sanitized.length() > 80 ? sanitized.substring(0, 80) : sanitized;
    }

    private static String sanitizeM3uPathSegment(String value) {
        String cleaned = value.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        return cleaned.isEmpty() ? "track" : cleaned;
    }

    private static String stripNewlines(String value) {
        return value.replace('\r', ' ').replace('\n', ' ').trim();
    }

    public static String jobKey(UUID jobId) {
        return "sonus:import:" + jobId;
    }

    public static String tracksKey(UUID jobId) {
        return "sonus:import:" + jobId + ":tracks";
    }

    public static String userIndexKey(UUID userId) {
        return "sonus:import:user:" + userId;
    }

    public record ExportedPlaylistFile(
            String fileName,
            String contentType,
            byte[] content
    ) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record StoredImportJob(
            UUID jobId,
            UUID userId,
            ImportJobStatus status,
            int processedCount,
            int totalCount,
            int matchedCount,
            int unmatchedCount,
            UUID playlistId,
            UUID targetPlaylistId,
            String playlistName,
            String sourceFileName,
            boolean includeSoundCloudFallback,
            List<UnmatchedTrackDto> unmatchedTracks,
            String errorMessage,
            Instant createdAt,
            Instant updatedAt
    ) {
        public ImportJobResponse toResponse() {
            return new ImportJobResponse(
                    jobId,
                    status,
                    processedCount,
                    totalCount,
                    matchedCount,
                    unmatchedCount,
                    playlistId,
                    playlistName,
                    sourceFileName,
                    includeSoundCloudFallback,
                    unmatchedTracks != null ? unmatchedTracks : List.of(),
                    errorMessage,
                    createdAt,
                    updatedAt
            );
        }
    }
}
