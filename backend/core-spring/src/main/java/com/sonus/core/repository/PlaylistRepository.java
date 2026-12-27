package com.sonus.core.repository;

import com.sonus.core.domain.entity.Playlist;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PlaylistRepository extends JpaRepository<Playlist, UUID> {

    @EntityGraph(attributePaths = {"user"})
    List<Playlist> findByUserIdOrderByUpdatedAtDesc(UUID userId);

    @EntityGraph(attributePaths = {"user"})
    Optional<Playlist> findWithUserById(UUID id);
}
