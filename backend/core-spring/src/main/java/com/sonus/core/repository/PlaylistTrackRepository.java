package com.sonus.core.repository;

import com.sonus.core.domain.entity.PlaylistTrack;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface PlaylistTrackRepository extends JpaRepository<PlaylistTrack, UUID> {

    @Query("""
            SELECT pt FROM PlaylistTrack pt
            JOIN FETCH pt.track
            WHERE pt.playlist.id = :playlistId
            ORDER BY pt.position ASC
            """)
    List<PlaylistTrack> findByPlaylistIdWithTrackOrderByPositionAsc(@Param("playlistId") UUID playlistId);

    Optional<PlaylistTrack> findByPlaylistIdAndTrackId(UUID playlistId, UUID trackId);

    boolean existsByPlaylistIdAndTrackId(UUID playlistId, UUID trackId);

    @Query("SELECT COALESCE(MAX(pt.position), -1) FROM PlaylistTrack pt WHERE pt.playlist.id = :playlistId")
    int findMaxPositionByPlaylistId(@Param("playlistId") UUID playlistId);

    long countByPlaylistId(UUID playlistId);

    @Query("""
            SELECT pt.playlist.id, COUNT(pt.id)
            FROM PlaylistTrack pt
            WHERE pt.playlist.id IN :playlistIds
            GROUP BY pt.playlist.id
            """)
    List<Object[]> countTracksByPlaylistIds(@Param("playlistIds") Collection<UUID> playlistIds);

    @Query("""
            SELECT pt.playlist.id, pt.track.coverUrl
            FROM PlaylistTrack pt
            WHERE pt.playlist.id IN :playlistIds
              AND pt.track.coverUrl IS NOT NULL
              AND pt.track.coverUrl <> ''
            ORDER BY pt.playlist.id ASC, pt.position ASC
            """)
    List<Object[]> findCoverUrlsByPlaylistIds(@Param("playlistIds") Collection<UUID> playlistIds);
}
