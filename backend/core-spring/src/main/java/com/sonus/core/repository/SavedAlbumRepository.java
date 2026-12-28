package com.sonus.core.repository;

import com.sonus.core.domain.entity.SavedAlbum;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SavedAlbumRepository extends JpaRepository<SavedAlbum, UUID> {

    List<SavedAlbum> findByUserIdOrderBySavedAtDesc(UUID userId);

    Optional<SavedAlbum> findByUserIdAndBrowseId(UUID userId, String browseId);

    boolean existsByUserIdAndBrowseId(UUID userId, String browseId);

    void deleteByUserIdAndBrowseId(UUID userId, String browseId);
}
