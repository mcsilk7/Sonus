package com.sonus.core.service;

import com.sonus.core.domain.entity.Track;
import com.sonus.core.dto.common.PageResponse;
import com.sonus.core.dto.track.TrackResponse;
import com.sonus.core.dto.track.TrackUpsertRequest;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.TrackRepository;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class TrackService {

    private final TrackRepository trackRepository;
    private final LikedTrackRepository likedTrackRepository;

    public TrackService(TrackRepository trackRepository, LikedTrackRepository likedTrackRepository) {
        this.trackRepository = trackRepository;
        this.likedTrackRepository = likedTrackRepository;
    }

    @Transactional
    public TrackResponse upsertTrack(UUID userId, TrackUpsertRequest request) {
        String externalId = request.externalId().trim();
        Track track = trackRepository
                .findBySourceProviderAndExternalId(request.sourceProvider(), externalId)
                .map(existing -> {
                    existing.setTitle(request.title().trim());
                    existing.setArtist(request.artist().trim());
                    if (request.album() != null) {
                        existing.setAlbum(request.album().trim());
                    }
                    if (request.durationMs() != null) {
                        existing.setDurationMs(request.durationMs());
                    }
                    if (request.coverUrl() != null) {
                        existing.setCoverUrl(request.coverUrl().trim());
                    }
                    if (request.sourceUrl() != null) {
                        existing.setSourceUrl(request.sourceUrl().trim());
                    }
                    return existing;
                })
                .orElseGet(() -> new Track(
                        request.sourceProvider(),
                        externalId,
                        request.title().trim(),
                        request.artist().trim(),
                        request.album() != null ? request.album().trim() : null,
                        request.durationMs() != null ? request.durationMs() : 0,
                        request.coverUrl() != null ? request.coverUrl().trim() : null,
                        request.sourceUrl() != null ? request.sourceUrl().trim() : null
                ));

        Track saved = trackRepository.save(track);
        boolean liked = likedTrackRepository.existsByIdUserIdAndIdTrackId(userId, saved.getId());
        return TrackResponse.from(saved, liked);
    }

    @Transactional(readOnly = true)
    public TrackResponse getTrack(UUID userId, UUID trackId) {
        Track track = trackRepository.findById(trackId)
                .orElseThrow(() -> new ResourceNotFoundException("Track not found: " + trackId));
        boolean liked = likedTrackRepository.existsByIdUserIdAndIdTrackId(userId, trackId);
        return TrackResponse.from(track, liked);
    }

    @Transactional(readOnly = true)
    public PageResponse<TrackResponse> listTracks(UUID userId, String query, Pageable pageable) {
        Page<Track> page = (query != null && !query.isBlank())
                ? trackRepository.searchLocalCatalog(query.trim(), pageable)
                : trackRepository.findAll(pageable);

        List<UUID> trackIds = page.getContent().stream().map(Track::getId).toList();
        Set<UUID> likedIds = trackIds.isEmpty()
                ? Collections.emptySet()
                : likedTrackRepository.findLikedTrackIds(userId, trackIds);

        Page<TrackResponse> mapped = page.map(track -> TrackResponse.from(track, likedIds.contains(track.getId())));
        return PageResponse.from(mapped);
    }
}
