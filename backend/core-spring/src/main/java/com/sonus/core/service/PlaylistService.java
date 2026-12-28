package com.sonus.core.service;

import com.sonus.core.domain.entity.Playlist;
import com.sonus.core.domain.entity.PlaylistTrack;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.entity.User;
import com.sonus.core.dto.playlist.AddPlaylistTrackRequest;
import com.sonus.core.dto.playlist.CreatePlaylistRequest;
import com.sonus.core.dto.playlist.PlaylistDetailResponse;
import com.sonus.core.dto.playlist.PlaylistSummaryResponse;
import com.sonus.core.dto.playlist.PlaylistTrackItemResponse;
import com.sonus.core.dto.playlist.ReorderPlaylistTracksRequest;
import com.sonus.core.dto.playlist.UpdatePlaylistRequest;
import com.sonus.core.dto.track.TrackResponse;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.exception.ConflictException;
import com.sonus.core.exception.ForbiddenException;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.PlaylistRepository;
import com.sonus.core.repository.PlaylistTrackRepository;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.repository.UserRepository;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PlaylistService {

    private final PlaylistRepository playlistRepository;
    private final PlaylistTrackRepository playlistTrackRepository;
    private final TrackRepository trackRepository;
    private final UserRepository userRepository;
    private final LikedTrackRepository likedTrackRepository;

    public PlaylistService(
            PlaylistRepository playlistRepository,
            PlaylistTrackRepository playlistTrackRepository,
            TrackRepository trackRepository,
            UserRepository userRepository,
            LikedTrackRepository likedTrackRepository
    ) {
        this.playlistRepository = playlistRepository;
        this.playlistTrackRepository = playlistTrackRepository;
        this.trackRepository = trackRepository;
        this.userRepository = userRepository;
        this.likedTrackRepository = likedTrackRepository;
    }

    @Transactional(readOnly = true)
    public List<PlaylistSummaryResponse> getUserPlaylists(UUID userId) {
        List<Playlist> playlists = playlistRepository.findByUserIdOrderByUpdatedAtDesc(userId);
        if (playlists.isEmpty()) {
            return List.of();
        }

        List<UUID> ids = playlists.stream().map(Playlist::getId).toList();
        Map<UUID, Long> trackCounts = new HashMap<>();
        for (Object[] row : playlistTrackRepository.countTracksByPlaylistIds(ids)) {
            trackCounts.put((UUID) row[0], (Long) row[1]);
        }

        Map<UUID, Set<String>> coverUrlsByPlaylist = new HashMap<>();
        for (Object[] row : playlistTrackRepository.findCoverUrlsByPlaylistIds(ids)) {
            UUID pid = (UUID) row[0];
            String url = (String) row[1];
            if (url == null || url.isBlank()) {
                continue;
            }
            Set<String> bucket = coverUrlsByPlaylist.computeIfAbsent(pid, k -> new LinkedHashSet<>());
            if (bucket.size() < 4) {
                bucket.add(url.trim());
            }
        }

        return playlists.stream()
                .map(playlist -> PlaylistSummaryResponse.from(
                        playlist,
                        trackCounts.getOrDefault(playlist.getId(), 0L),
                        new ArrayList<>(coverUrlsByPlaylist.getOrDefault(playlist.getId(), Collections.emptySet()))
                ))
                .toList();
    }

    @Transactional
    public PlaylistSummaryResponse createPlaylist(UUID userId, CreatePlaylistRequest request) {
        User owner = userRepository.findById(userId)
                .orElseThrow(() -> new ResourceNotFoundException("User not found"));

        Playlist playlist = new Playlist(
                owner,
                request.name().trim(),
                request.description() != null ? request.description().trim() : null,
                request.coverUrl() != null ? request.coverUrl().trim() : null,
                Boolean.TRUE.equals(request.isPublic())
        );

        Playlist saved = playlistRepository.save(playlist);
        return PlaylistSummaryResponse.from(saved, 0L);
    }

    @Transactional(readOnly = true)
    public PlaylistDetailResponse getPlaylistDetail(UUID userId, UUID playlistId) {
        Playlist playlist = playlistRepository.findWithUserById(playlistId)
                .orElseThrow(() -> new ResourceNotFoundException("Playlist not found: " + playlistId));

        if (!playlist.isPublic() && !playlist.getUser().getId().equals(userId)) {
            throw new ForbiddenException("You do not have access to this playlist");
        }

        return buildDetailResponse(userId, playlist);
    }

    @Transactional
    public PlaylistSummaryResponse updatePlaylist(UUID userId, UUID playlistId, UpdatePlaylistRequest request) {
        Playlist playlist = requireOwnedPlaylist(userId, playlistId);

        if (request.name() != null) {
            String trimmedName = request.name().trim();
            if (trimmedName.isEmpty()) {
                throw new BadRequestException("Playlist name cannot be blank");
            }
            playlist.setName(trimmedName);
        }
        if (request.description() != null) {
            playlist.setDescription(request.description().trim());
        }
        if (request.coverUrl() != null) {
            playlist.setCoverUrl(request.coverUrl().trim());
        }
        if (request.isPublic() != null) {
            playlist.setPublic(request.isPublic());
        }

        Playlist saved = playlistRepository.save(playlist);
        long trackCount = playlistTrackRepository.countByPlaylistId(saved.getId());
        return PlaylistSummaryResponse.from(saved, trackCount);
    }

    @Transactional
    public void deletePlaylist(UUID userId, UUID playlistId) {
        Playlist playlist = requireOwnedPlaylist(userId, playlistId);
        playlistRepository.delete(playlist);
    }

    @Transactional
    public PlaylistDetailResponse addTrack(UUID userId, UUID playlistId, AddPlaylistTrackRequest request) {
        Playlist playlist = requireOwnedPlaylist(userId, playlistId);

        if (playlistTrackRepository.existsByPlaylistIdAndTrackId(playlistId, request.trackId())) {
            throw new ConflictException("Track is already in this playlist");
        }

        Track track = trackRepository.findById(request.trackId())
                .orElseThrow(() -> new ResourceNotFoundException("Track not found: " + request.trackId()));

        int nextPosition = playlistTrackRepository.findMaxPositionByPlaylistId(playlistId) + 1;
        playlistTrackRepository.save(new PlaylistTrack(playlist, track, nextPosition));

        return buildDetailResponse(userId, playlist);
    }

    @Transactional
    public PlaylistDetailResponse removeTrack(UUID userId, UUID playlistId, UUID trackId) {
        Playlist playlist = requireOwnedPlaylist(userId, playlistId);

        PlaylistTrack entry = playlistTrackRepository.findByPlaylistIdAndTrackId(playlistId, trackId)
                .orElseThrow(() -> new ResourceNotFoundException("Track is not in this playlist"));

        playlistTrackRepository.delete(entry);
        playlistTrackRepository.flush();

        List<PlaylistTrack> remaining = playlistTrackRepository.findByPlaylistIdWithTrackOrderByPositionAsc(playlistId);
        for (int i = 0; i < remaining.size(); i++) {
            remaining.get(i).setPosition(i);
        }
        playlistTrackRepository.saveAll(remaining);

        return buildDetailResponse(userId, playlist);
    }

    @Transactional
    public PlaylistDetailResponse reorderTracks(
            UUID userId,
            UUID playlistId,
            ReorderPlaylistTracksRequest request
    ) {
        Playlist playlist = requireOwnedPlaylist(userId, playlistId);
        List<PlaylistTrack> existing = playlistTrackRepository.findByPlaylistIdWithTrackOrderByPositionAsc(playlistId);

        List<UUID> requestedIds = request.trackIds();
        Set<UUID> requestedSet = new HashSet<>(requestedIds);
        if (requestedSet.size() != requestedIds.size()) {
            throw new BadRequestException("trackIds must not contain duplicates");
        }
        if (existing.size() != requestedIds.size()) {
            throw new BadRequestException("trackIds must contain all tracks currently in the playlist");
        }

        Map<UUID, PlaylistTrack> byTrackId = new HashMap<>();
        for (PlaylistTrack item : existing) {
            byTrackId.put(item.getTrack().getId(), item);
        }

        for (int pos = 0; pos < requestedIds.size(); pos++) {
            UUID trackId = requestedIds.get(pos);
            PlaylistTrack item = byTrackId.get(trackId);
            if (item == null) {
                throw new BadRequestException("Track does not belong to playlist: " + trackId);
            }
            item.setPosition(pos);
        }

        playlistTrackRepository.saveAll(existing);
        return buildDetailResponse(userId, playlist);
    }

    private Playlist requireOwnedPlaylist(UUID userId, UUID playlistId) {
        Playlist playlist = playlistRepository.findWithUserById(playlistId)
                .orElseThrow(() -> new ResourceNotFoundException("Playlist not found: " + playlistId));
        if (!playlist.getUser().getId().equals(userId)) {
            throw new ForbiddenException("Only the playlist owner can modify this playlist");
        }
        return playlist;
    }

    private PlaylistDetailResponse buildDetailResponse(UUID userId, Playlist playlist) {
        List<PlaylistTrack> items = playlistTrackRepository.findByPlaylistIdWithTrackOrderByPositionAsc(playlist.getId());
        List<UUID> trackIds = items.stream().map(pt -> pt.getTrack().getId()).toList();
        Set<UUID> likedIds = trackIds.isEmpty()
                ? Collections.emptySet()
                : likedTrackRepository.findLikedTrackIds(userId, trackIds);

        List<PlaylistTrackItemResponse> trackResponses = items.stream()
                .map(pt -> new PlaylistTrackItemResponse(
                        pt.getPosition(),
                        pt.getAddedAt(),
                        TrackResponse.from(pt.getTrack(), likedIds.contains(pt.getTrack().getId()))
                ))
                .toList();

        return PlaylistDetailResponse.from(playlist, trackResponses);
    }
}
