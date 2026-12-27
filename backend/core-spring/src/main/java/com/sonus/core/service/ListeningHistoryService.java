package com.sonus.core.service;

import com.sonus.core.domain.entity.ListeningHistory;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.entity.User;
import com.sonus.core.dto.common.PageResponse;
import com.sonus.core.dto.history.ListeningHistoryResponse;
import com.sonus.core.dto.history.RecordPlayRequest;
import com.sonus.core.events.TrackPlayedEvent;
import com.sonus.core.events.TrackPlayedEventPublisher;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.ListeningHistoryRepository;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.repository.UserRepository;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.UUID;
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
