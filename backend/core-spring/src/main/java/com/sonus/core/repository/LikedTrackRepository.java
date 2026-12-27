package com.sonus.core.repository;

import com.sonus.core.domain.entity.LikedTrack;
import com.sonus.core.domain.entity.LikedTrackId;
import java.util.Collection;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface LikedTrackRepository extends JpaRepository<LikedTrack, LikedTrackId> {

    @EntityGraph(attributePaths = {"track"})
    Page<LikedTrack> findByUserIdOrderByLikedAtDesc(UUID userId, Pageable pageable);

    boolean existsByIdUserIdAndIdTrackId(UUID userId, UUID trackId);

    void deleteByIdUserIdAndIdTrackId(UUID userId, UUID trackId);

    @Query("""
            SELECT lt.id.trackId
            FROM LikedTrack lt
            WHERE lt.id.userId = :userId AND lt.id.trackId IN :trackIds
            """)
    Set<UUID> findLikedTrackIds(@Param("userId") UUID userId, @Param("trackIds") Collection<UUID> trackIds);
}
