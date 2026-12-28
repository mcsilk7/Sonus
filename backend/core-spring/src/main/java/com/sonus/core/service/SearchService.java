package com.sonus.core.service;

import com.sonus.core.client.MediaEngineClient;
import com.sonus.core.client.dto.FastApiSearchResponseDto;
import com.sonus.core.client.dto.FastApiSearchTrackDto;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.enums.SourceProvider;
import com.sonus.core.dto.search.SearchResponse;
import com.sonus.core.dto.track.TrackResponse;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.TrackRepository;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SearchService {

    private static final List<SourceProvider> DEFAULT_PROVIDERS =
            List.of(SourceProvider.YOUTUBE, SourceProvider.SOUNDCLOUD, SourceProvider.LOCAL);

    private final MediaEngineClient mediaEngineClient;
    private final TrackRepository trackRepository;
    private final LikedTrackRepository likedTrackRepository;

    public SearchService(
            MediaEngineClient mediaEngineClient,
            TrackRepository trackRepository,
            LikedTrackRepository likedTrackRepository
    ) {
        this.mediaEngineClient = mediaEngineClient;
        this.trackRepository = trackRepository;
        this.likedTrackRepository = likedTrackRepository;
    }

    @Transactional
    public SearchResponse search(UUID userId, String query, List<SourceProvider> providers, int limit) {
        if (query == null || query.isBlank()) {
            throw new BadRequestException("Search query 'q' must not be blank");
        }

        String trimmedQuery = query.trim();
        List<SourceProvider> targetProviders = (providers == null || providers.isEmpty())
                ? DEFAULT_PROVIDERS
                : providers.stream().distinct().toList();
        int boundedLimit = Math.min(Math.max(1, limit), 25);

        FastApiSearchResponseDto upstream = mediaEngineClient.search(trimmedQuery, targetProviders, boundedLimit);

        List<Track> unifiedTracks = new ArrayList<>();
        List<FastApiSearchTrackDto> matchedDtos = new ArrayList<>();
        Set<String> seenKeys = new LinkedHashSet<>();

        if (upstream.results() != null) {
            for (FastApiSearchTrackDto dto : upstream.results()) {
                if (dto.sourceProvider() == null || dto.externalId() == null || dto.externalId().isBlank()) {
                    continue;
                }
                String dedupKey = dto.sourceProvider().name() + "::" + dto.externalId().trim();
                if (!seenKeys.add(dedupKey)) {
                    continue;
                }
                Track persisted = resolveOrCreateTrack(dto);
                if (persisted != null) {
                    unifiedTracks.add(persisted);
                    matchedDtos.add(dto);
                }
            }
        }

        List<UUID> trackIds = unifiedTracks.stream().map(Track::getId).toList();
        Set<UUID> likedIds = trackIds.isEmpty()
                ? Collections.emptySet()
                : likedTrackRepository.findLikedTrackIds(userId, trackIds);

        List<TrackResponse> responses = new ArrayList<>(unifiedTracks.size());
        for (int i = 0; i < unifiedTracks.size(); i++) {
            Track track = unifiedTracks.get(i);
            FastApiSearchTrackDto dto = matchedDtos.get(i);
            responses.add(TrackResponse.from(
                    track,
                    likedIds.contains(track.getId()),
                    dto.artistBrowseId(),
                    dto.albumBrowseId()
            ));
        }

        Map<String, String> providerErrors = upstream.providerErrors() != null
                ? upstream.providerErrors()
                : Collections.emptyMap();

        return new SearchResponse(trimmedQuery, responses, providerErrors);
    }

    private Track resolveOrCreateTrack(FastApiSearchTrackDto dto) {
        if (dto.sourceProvider() == SourceProvider.LOCAL && dto.trackId() != null) {
            return trackRepository.findById(dto.trackId()).orElse(null);
        }

        String externalId = dto.externalId().trim();
        return trackRepository.findBySourceProviderAndExternalId(dto.sourceProvider(), externalId)
                .map(existing -> {
                    boolean changed = false;
                    if ((existing.getCoverUrl() == null || existing.getCoverUrl().isBlank())
                            && dto.coverUrl() != null && !dto.coverUrl().isBlank()) {
                        existing.setCoverUrl(dto.coverUrl().trim());
                        changed = true;
                    }
                    if ((existing.getSourceUrl() == null || existing.getSourceUrl().isBlank())
                            && dto.sourceUrl() != null && !dto.sourceUrl().isBlank()) {
                        existing.setSourceUrl(dto.sourceUrl().trim());
                        changed = true;
                    }
                    if ((existing.getDurationMs() == null || existing.getDurationMs() == 0)
                            && dto.durationMs() != null && dto.durationMs() > 0) {
                        existing.setDurationMs(dto.durationMs());
                        changed = true;
                    }
                    return changed ? trackRepository.save(existing) : existing;
                })
                .orElseGet(() -> trackRepository.save(new Track(
                        dto.sourceProvider(),
                        externalId,
                        dto.title() != null && !dto.title().isBlank() ? dto.title().trim() : "Untitled",
                        dto.artist() != null && !dto.artist().isBlank() ? dto.artist().trim() : "Unknown Artist",
                        dto.album() != null && !dto.album().isBlank() ? dto.album().trim() : null,
                        dto.durationMs() != null ? dto.durationMs() : 0,
                        dto.coverUrl() != null && !dto.coverUrl().isBlank() ? dto.coverUrl().trim() : null,
                        dto.sourceUrl() != null && !dto.sourceUrl().isBlank() ? dto.sourceUrl().trim() : null
                )));
    }
}
