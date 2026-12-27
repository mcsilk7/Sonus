package com.sonus.core.service;

import com.sonus.core.domain.entity.ListeningHistory;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.entity.User;
import com.sonus.core.dto.common.PageResponse;
import com.sonus.core.dto.history.ListeningHistoryResponse;
import com.sonus.core.dto.history.OfflineHistoryEntryRequest;
import com.sonus.core.dto.history.RecordPlayRequest;
import com.sonus.core.dto.history.SyncHistoryRequest;
import com.sonus.core.dto.history.SyncHistoryResponse;
import com.sonus.core.events.TrackPlayedEvent;
import com.sonus.core.events.TrackPlayedEventPublisher;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.ListeningHistoryRepository;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.repository.UserRepository;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ListeningHistoryService {

    private final ListeningHistoryRepository historyRepository;
    private final TrackRepository trackRepository;
    private final UserRepository userRepository;
    private final LikedTrackRepository likedTrackRepository;
    private final TrackPlayedEventPublisher eventPublisher;

    public ListeningHistoryService(
            ListeningHistoryRepository historyRepository,
            TrackRepository trackRepository,
            UserRepository userRepository,
            LikedTrackRepository likedTrackRepository,
            TrackPlayedEventPublisher eventPublisher
    ) {
        this.historyRepository = historyRepository;
        this.trackRepository = trackRepository;
        this.userRepository = userRepository;
        this.likedTrackRepository = likedTrackRepository;
        this.eventPublisher = eventPublisher;
    }

    @Transactional
    public ListeningHistoryResponse recordPlay(UUID userId, RecordPlayRequest request) {
        if (request.completed() && request.skipped()) {
            throw new BadRequestException("A playback event cannot be both completed and skipped");
        }

        Track track = trackRepository.findById(request.trackId())
                .orElseThrow(() -> new ResourceNotFoundException("Track not found: " + request.trackId()));
        User user = userRepository.getReferenceById(userId);

        int listenedMs = request.listenedMs() != null ? request.listenedMs() : 0;
        ListeningHistory entry = historyRepository.saveAndFlush(
                new ListeningHistory(user, track, listenedMs, request.completed(), request.skipped())
        );

        TrackPlayedEvent event = new TrackPlayedEvent(
                entry.getId(),
                userId,
                track.getId(),
                track.getSourceProvider(),
                track.getExternalId(),
                entry.getListenedMs(),
                entry.isCompleted(),
                entry.isSkipped(),
                entry.getPlayedAt()
        );
        eventPublisher.publishAfterCommit(event);

        boolean liked = likedTrackRepository.existsByIdUserIdAndIdTrackId(userId, track.getId());
        return ListeningHistoryResponse.from(entry, liked);
    }

    @Transactional
    public SyncHistoryResponse syncOfflineHistory(UUID userId, SyncHistoryRequest request) {
        List<OfflineHistoryEntryRequest> rawEntries = request.entries();
        for (OfflineHistoryEntryRequest entry : rawEntries) {
            if (entry.completed() && entry.skipped()) {
                throw new BadRequestException("A playback event cannot be both completed and skipped");
            }
        }

        // Process offline events in chronological order so ML taste moving average reflects real order
        List<OfflineHistoryEntryRequest> orderedEntries = rawEntries.stream()
                .sorted(Comparator.comparing(
                        entry -> entry.playedAt() != null ? entry.playedAt() : Instant.now()
                ))
                .toList();

        List<UUID> distinctTrackIds = orderedEntries.stream()
                .map(OfflineHistoryEntryRequest::trackId)
                .distinct()
                .toList();

        Map<UUID, Track> tracksById = trackRepository.findAllById(distinctTrackIds).stream()
                .collect(Collectors.toMap(Track::getId, Function.identity()));

        User user = userRepository.getReferenceById(userId);
        List<ListeningHistory> toPersist = new ArrayList<>(orderedEntries.size());
        int skippedMissingTracks = 0;

        for (OfflineHistoryEntryRequest item : orderedEntries) {
            Track track = tracksById.get(item.trackId());
            if (track == null) {
                skippedMissingTracks++;
                continue;
            }
            int listenedMs = item.listenedMs() != null ? item.listenedMs() : 0;
            Instant playedAt = item.playedAt() != null ? item.playedAt() : Instant.now();
            toPersist.add(new ListeningHistory(
                    user,
                    track,
                    listenedMs,
                    item.completed(),
                    item.skipped(),
                    playedAt
            ));
        }

        if (toPersist.isEmpty()) {
            return new SyncHistoryResponse(0, skippedMissingTracks, List.of());
        }

        List<ListeningHistory> savedEntries = historyRepository.saveAllAndFlush(toPersist);

        List<UUID> savedTrackIds = savedEntries.stream()
                .map(entry -> entry.getTrack().getId())
                .distinct()
                .toList();
        Set<UUID> likedIds = likedTrackRepository.findLikedTrackIds(userId, savedTrackIds);

        List<ListeningHistoryResponse> responses = new ArrayList<>(savedEntries.size());
        for (ListeningHistory entry : savedEntries) {
            Track track = entry.getTrack();
            TrackPlayedEvent event = new TrackPlayedEvent(
                    entry.getId(),
                    userId,
                    track.getId(),
                    track.getSourceProvider(),
                    track.getExternalId(),
                    entry.getListenedMs(),
                    entry.isCompleted(),
                    entry.isSkipped(),
                    entry.getPlayedAt()
            );
            eventPublisher.publishAfterCommit(event);
            responses.add(ListeningHistoryResponse.from(entry, likedIds.contains(track.getId())));
        }

        return new SyncHistoryResponse(savedEntries.size(), skippedMissingTracks, responses);
    }

    @Transactional(readOnly = true)
    public PageResponse<ListeningHistoryResponse> getUserHistory(UUID userId, Pageable pageable) {
        Page<ListeningHistory> page = historyRepository.findByUserIdOrderByPlayedAtDesc(userId, pageable);

        List<UUID> trackIds = page.getContent().stream()
                .map(entry -> entry.getTrack().getId())
                .distinct()
                .toList();
        Set<UUID> likedIds = trackIds.isEmpty()
                ? Collections.emptySet()
                : likedTrackRepository.findLikedTrackIds(userId, trackIds);

        Page<ListeningHistoryResponse> mapped = page.map(
                entry -> ListeningHistoryResponse.from(entry, likedIds.contains(entry.getTrack().getId()))
        );
        return PageResponse.from(mapped);
    }
}
