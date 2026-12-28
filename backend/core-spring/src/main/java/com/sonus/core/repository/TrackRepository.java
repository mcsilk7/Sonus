package com.sonus.core.repository;

import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.enums.SourceProvider;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface TrackRepository extends JpaRepository<Track, UUID> {

    Optional<Track> findBySourceProviderAndExternalId(SourceProvider sourceProvider, String externalId);

    List<Track> findBySourceProviderAndExternalIdIn(SourceProvider sourceProvider, Collection<String> externalIds);

    @Query("""
            SELECT t FROM Track t
            WHERE LOWER(t.title) LIKE LOWER(CONCAT('%', :query, '%'))
               OR LOWER(t.artist) LIKE LOWER(CONCAT('%', :query, '%'))
               OR (t.album IS NOT NULL AND LOWER(t.album) LIKE LOWER(CONCAT('%', :query, '%')))
            """)
    Page<Track> searchLocalCatalog(@Param("query") String query, Pageable pageable);
}
