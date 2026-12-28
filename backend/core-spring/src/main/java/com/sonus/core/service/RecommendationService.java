package com.sonus.core.service;

import com.sonus.core.client.MediaEngineClient;
import com.sonus.core.client.dto.FastApiAutoplayRecommendationsResponseDto;
import com.sonus.core.client.dto.FastApiAutoplayRequestDto;
import com.sonus.core.client.dto.FastApiHomeRecommendationsResponseDto;
import com.sonus.core.client.dto.FastApiRecommendedTrackDto;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.dto.recommendation.AutoplayRecommendationsResponse;
import com.sonus.core.dto.recommendation.AutoplayRequest;
import com.sonus.core.dto.recommendation.HomeRecommendationsResponse;
import com.sonus.core.dto.recommendation.RecommendedTrackResponse;
import com.sonus.core.dto.track.TrackResponse;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.TrackRepository;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RecommendationService {

    private static final int DEFAULT_AUTOPLAY_LIMIT = 10;

    private final MediaEngineClient mediaEngineClient;
    private final TrackRepository trackRepository;
    private final LikedTrackRepository likedTrackRepository;

    public RecommendationService(
            MediaEngineClient mediaEngineClient,
            TrackRepository trackRepository,
            LikedTrackRepository likedTrackRepository
    ) {
        this.mediaEngineClient = mediaEngineClient;
        this.trackRepository = trackRepository;
        this.likedTrackRepository = likedTrackRepository;
    }

    @Transactional(readOnly = true)
    public HomeRecommendationsResponse getHomeRecommendations(UUID userId, int limit) {
        int boundedLimit = Math.min(Math.max(1, limit), 50);
        FastApiHomeRecommendationsResponseDto upstream =
                mediaEngineClient.getHomeRecommendations(userId, boundedLimit);

        List<RecommendedTrackResponse> items = enrichWithLikes(userId, upstream.items());
        return new HomeRecommendationsResponse(upstream.coldStart(), items);
    }

    @Transactional(readOnly = true)
    public AutoplayRecommendationsResponse getAutoplayRecommendations(
            UUID userId,
            AutoplayRequest request
    ) {
        if (request == null || request.trackIds() == null) {
            throw new BadRequestException("trackIds must contain 1 to 3 track UUIDs");
        }

        List<UUID> seedIds = new ArrayList<>(new LinkedHashSet<>(
                request.trackIds().stream().filter(Objects::nonNull).toList()
        ));
        if (seedIds.isEmpty() || seedIds.size() > 3) {
            throw new BadRequestException("trackIds must contain 1 to 3 distinct track UUIDs");
        }

        List<UUID> excludeIds = request.excludeTrackIds() == null
                ? Collections.emptyList()
                : request.excludeTrackIds().stream().filter(Objects::nonNull).distinct().toList();

        int boundedLimit = request.limit() != null
                ? Math.min(Math.max(1, request.limit()), 30)
                : DEFAULT_AUTOPLAY_LIMIT;

        FastApiAutoplayRequestDto upstreamRequest = new FastApiAutoplayRequestDto(
                seedIds,
                excludeIds,
                userId,
                boundedLimit
        );
        FastApiAutoplayRecommendationsResponseDto upstream =
                mediaEngineClient.getAutoplayRecommendations(upstreamRequest);

        List<RecommendedTrackResponse> items = enrichWithLikes(userId, upstream.items());
        List<UUID> responseSeeds = upstream.seedTrackIds() != null && !upstream.seedTrackIds().isEmpty()
                ? upstream.seedTrackIds()
                : seedIds;

        return new AutoplayRecommendationsResponse(responseSeeds, items);
    }

    private List<RecommendedTrackResponse> enrichWithLikes(
            UUID userId,
            List<FastApiRecommendedTrackDto> rawItems
    ) {
        if (rawItems == null || rawItems.isEmpty()) {
            return Collections.emptyList();
        }

        List<UUID> trackIds = rawItems.stream()
                .map(FastApiRecommendedTrackDto::trackId)
                .filter(Objects::nonNull)
                .distinct()
                .toList();

        if (trackIds.isEmpty()) {
            return Collections.emptyList();
        }

        Map<UUID, Track> tracksById = trackRepository.findAllById(trackIds).stream()
                .collect(Collectors.toMap(Track::getId, Function.identity()));
        Set<UUID> likedIds = likedTrackRepository.findLikedTrackIds(userId, trackIds);

        List<RecommendedTrackResponse> enriched = new ArrayList<>(rawItems.size());
        for (FastApiRecommendedTrackDto item : rawItems) {
            if (item.trackId() == null) {
                continue;
            }
            boolean isLiked = likedIds.contains(item.trackId());
            Track entity = tracksById.get(item.trackId());
            TrackResponse trackResponse = entity != null
                    ? TrackResponse.from(entity, isLiked)
                    : new TrackResponse(
                            item.trackId(),
                            item.sourceProvider(),
                            item.externalId(),
                            item.title(),
                            item.artist(),
                            item.album(),
                            item.durationMs() != null ? item.durationMs() : 0,
                            item.coverUrl(),
                            item.sourceUrl(),
                            item.cached(),
                            isLiked,
                            Instant.now(),
                            null,
                            null
                    );
            enriched.add(new RecommendedTrackResponse(
                    trackResponse,
                    isLiked,
                    item.score(),
                    item.reason()
            ));
        }
        return enriched;
    }
}
