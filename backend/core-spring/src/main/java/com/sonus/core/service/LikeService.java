package com.sonus.core.service;

import com.sonus.core.domain.entity.LikedTrack;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.entity.User;
import com.sonus.core.dto.common.PageResponse;
import com.sonus.core.dto.like.LikeStatusResponse;
import com.sonus.core.dto.like.LikedTrackResponse;
import com.sonus.core.dto.track.TrackResponse;
import com.sonus.core.events.TrackPlayedEventPublisher;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.repository.UserRepository;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class LikeService {

    private final LikedTrackRepository likedTrackRepository;
    private final TrackRepository trackRepository;
    private final UserRepository userRepository;
    private final TrackPlayedEventPublisher eventPublisher;

    public LikeService(
            LikedTrackRepository likedTrackRepository,
            TrackRepository trackRepository,
            UserRepository userRepository,
            TrackPlayedEventPublisher eventPublisher
    ) {
        this.likedTrackRepository = likedTrackRepository;
        this.trackRepository = trackRepository;
        this.userRepository = userRepository;
        this.eventPublisher = eventPublisher;
    }

    @Transactional(readOnly = true)
    public PageResponse<LikedTrackResponse> getLikedTracks(UUID userId, Pageable pageable) {
        Page<LikedTrackResponse> page = likedTrackRepository
                .findByUserIdOrderByLikedAtDesc(userId, pageable)
                .map(lt -> new LikedTrackResponse(
                        lt.getLikedAt(),
                        TrackResponse.from(lt.getTrack(), true)
                ));
        return PageResponse.from(page);
    }

    @Transactional
    public LikeStatusResponse likeTrack(UUID userId, UUID trackId) {
        Track track = trackRepository.findById(trackId)
                .orElseThrow(() -> new ResourceNotFoundException("Track not found: " + trackId));

        if (!likedTrackRepository.existsByIdUserIdAndIdTrackId(userId, trackId)) {
            User user = userRepository.getReferenceById(userId);
            likedTrackRepository.save(new LikedTrack(user, track));
            eventPublisher.publishTrackLikedAfterCommit(userId, track);
        }

        return new LikeStatusResponse(trackId, true);
    }

    @Transactional
    public void unlikeTrack(UUID userId, UUID trackId) {
        likedTrackRepository.deleteByIdUserIdAndIdTrackId(userId, trackId);
    }

    @Transactional(readOnly = true)
    public LikeStatusResponse getLikeStatus(UUID userId, UUID trackId) {
        boolean liked = likedTrackRepository.existsByIdUserIdAndIdTrackId(userId, trackId);
        return new LikeStatusResponse(trackId, liked);
    }
}
