package com.sonus.core.repository;

import com.sonus.core.domain.entity.ListeningHistory;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ListeningHistoryRepository extends JpaRepository<ListeningHistory, UUID> {

    @EntityGraph(attributePaths = {"track"})
    Page<ListeningHistory> findByUserIdOrderByPlayedAtDesc(UUID userId, Pageable pageable);
}
