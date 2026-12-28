package com.sonus.core.repository;

import com.sonus.core.domain.entity.SavedArtist;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SavedArtistRepository extends JpaRepository<SavedArtist, UUID> {

    List<SavedArtist> findByUserIdOrderBySavedAtDesc(UUID userId);

    Optional<SavedArtist> findByUserIdAndBrowseId(UUID userId, String browseId);

    boolean existsByUserIdAndBrowseId(UUID userId, String browseId);

    void deleteByUserIdAndBrowseId(UUID userId, String browseId);
}
