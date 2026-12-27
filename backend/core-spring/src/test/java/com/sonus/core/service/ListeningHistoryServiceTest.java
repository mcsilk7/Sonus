package com.sonus.core.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyIterable;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.sonus.core.domain.entity.ListeningHistory;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.entity.User;
import com.sonus.core.domain.enums.SourceProvider;
import com.sonus.core.dto.history.ListeningHistoryResponse;
import com.sonus.core.dto.history.OfflineHistoryEntryRequest;
import com.sonus.core.dto.history.RecordPlayRequest;
import com.sonus.core.dto.history.SyncHistoryRequest;
import com.sonus.core.dto.history.SyncHistoryResponse;
import com.sonus.core.events.TrackPlayedEvent;
import com.sonus.core.events.TrackPlayedEventPublisher;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.ListeningHistoryRepository;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.repository.UserRepository;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

@ExtendWith(MockitoExtension.class)
class ListeningHistoryServiceTest {

    @Mock
    private ListeningHistoryRepository historyRepository;
    @Mock
    private TrackRepository trackRepository;
    @Mock
    private UserRepository userRepository;
    @Mock
    private LikedTrackRepository likedTrackRepository;
    @Mock
    private TrackPlayedEventPublisher eventPublisher;

    private ListeningHistoryService service;

    @BeforeEach
    void setUp() {
        service = new ListeningHistoryService(
                historyRepository,
                trackRepository,
                userRepository,
                likedTrackRepository,
                eventPublisher
        );
    }

    @Test
    void shouldSaveHistoryAndPublishTrackPlayedEvent() {
        UUID userId = UUID.randomUUID();
        UUID trackId = UUID.randomUUID();
        UUID historyId = UUID.randomUUID();

        User user = new User("listener@sonus.app", "listener", "hashed");
        ReflectionTestUtils.setField(user, "id", userId);

        Track track = new Track(
                SourceProvider.YOUTUBE,
                "dQw4w9WgXcQ",
                "Test Track",
                "Test Artist",
                null,
                213_000,
                null,
                "https://youtube.com/watch?v=dQw4w9WgXcQ"
        );
        ReflectionTestUtils.setField(track, "id", trackId);

        when(trackRepository.findById(trackId)).thenReturn(Optional.of(track));
        when(userRepository.getReferenceById(userId)).thenReturn(user);
        when(historyRepository.saveAndFlush(any(ListeningHistory.class))).thenAnswer(invocation -> {
            ListeningHistory saved = invocation.getArgument(0);
            ReflectionTestUtils.setField(saved, "id", historyId);
            ReflectionTestUtils.setField(saved, "playedAt", Instant.parse("2026-12-27T12:00:00Z"));
            return saved;
        });
        when(likedTrackRepository.existsByIdUserIdAndIdTrackId(userId, trackId)).thenReturn(true);

        ListeningHistoryResponse response = service.recordPlay(
                userId,
                new RecordPlayRequest(trackId, 210_000, true, false)
        );

        assertThat(response.id()).isEqualTo(historyId);
        assertThat(response.completed()).isTrue();
        assertThat(response.skipped()).isFalse();
        assertThat(response.track().liked()).isTrue();

        ArgumentCaptor<TrackPlayedEvent> eventCaptor = ArgumentCaptor.forClass(TrackPlayedEvent.class);
        verify(eventPublisher).publishAfterCommit(eventCaptor.capture());

        TrackPlayedEvent published = eventCaptor.getValue();
        assertThat(published.historyId()).isEqualTo(historyId);
        assertThat(published.userId()).isEqualTo(userId);
        assertThat(published.trackId()).isEqualTo(trackId);
        assertThat(published.sourceProvider()).isEqualTo(SourceProvider.YOUTUBE);
        assertThat(published.completed()).isTrue();
        assertThat(published.skipped()).isFalse();
    }

    @Test
    void shouldRejectCompletedAndSkippedBothTrue() {
        UUID userId = UUID.randomUUID();
        UUID trackId = UUID.randomUUID();

        assertThatThrownBy(() -> service.recordPlay(userId, new RecordPlayRequest(trackId, 5000, true, true)))
                .isInstanceOf(BadRequestException.class);

        verifyNoInteractions(historyRepository, eventPublisher);
    }

    @Test
    void shouldSyncOfflineHistoryBatchPreservingPlayedAtAndPublishingEventsInOrder() {
        UUID userId = UUID.randomUUID();
        UUID trackId1 = UUID.randomUUID();
        UUID trackId2 = UUID.randomUUID();
        UUID missingTrackId = UUID.randomUUID();

        User user = new User("offline@sonus.app", "offline", "hashed");
        ReflectionTestUtils.setField(user, "id", userId);

        Track track1 = new Track(
                SourceProvider.LOCAL,
                "sha256-aaa",
                "Offline Song 1",
                "Artist 1",
                null,
                180_000,
                null,
                null
        );
        ReflectionTestUtils.setField(track1, "id", trackId1);

        Track track2 = new Track(
                SourceProvider.YOUTUBE,
                "yt-bbb",
                "Offline Song 2",
                "Artist 2",
                null,
                200_000,
                null,
                "https://youtube.com/watch?v=yt-bbb"
        );
        ReflectionTestUtils.setField(track2, "id", trackId2);

        Instant earlier = Instant.parse("2026-12-26T09:00:00Z");
        Instant later = Instant.parse("2026-12-26T09:15:00Z");

        when(trackRepository.findAllById(anyIterable())).thenReturn(List.of(track1, track2));
        when(userRepository.getReferenceById(userId)).thenReturn(user);
        when(historyRepository.saveAllAndFlush(anyIterable())).thenAnswer(invocation -> {
            List<ListeningHistory> entries = invocation.getArgument(0);
            for (ListeningHistory entry : entries) {
                ReflectionTestUtils.setField(entry, "id", UUID.randomUUID());
            }
            return entries;
        });
        when(likedTrackRepository.findLikedTrackIds(userId, List.of(trackId1, trackId2)))
                .thenReturn(Set.of(trackId1));

        SyncHistoryRequest request = new SyncHistoryRequest(List.of(
                new OfflineHistoryEntryRequest(trackId2, 30_000, false, true, later),
                new OfflineHistoryEntryRequest(missingTrackId, 10_000, false, false, later),
                new OfflineHistoryEntryRequest(trackId1, 180_000, true, false, earlier)
        ));

        SyncHistoryResponse response = service.syncOfflineHistory(userId, request);

        assertThat(response.syncedCount()).isEqualTo(2);
        assertThat(response.skippedMissingTracks()).isEqualTo(1);
        assertThat(response.items()).hasSize(2);
        assertThat(response.items().get(0).playedAt()).isEqualTo(earlier);
        assertThat(response.items().get(0).track().id()).isEqualTo(trackId1);
        assertThat(response.items().get(0).track().liked()).isTrue();
        assertThat(response.items().get(1).playedAt()).isEqualTo(later);
        assertThat(response.items().get(1).track().id()).isEqualTo(trackId2);
        assertThat(response.items().get(1).skipped()).isTrue();

        ArgumentCaptor<TrackPlayedEvent> eventCaptor = ArgumentCaptor.forClass(TrackPlayedEvent.class);
        verify(eventPublisher, times(2)).publishAfterCommit(eventCaptor.capture());

        List<TrackPlayedEvent> published = eventCaptor.getAllValues();
        assertThat(published.get(0).trackId()).isEqualTo(trackId1);
        assertThat(published.get(0).playedAt()).isEqualTo(earlier);
        assertThat(published.get(0).completed()).isTrue();
        assertThat(published.get(1).trackId()).isEqualTo(trackId2);
        assertThat(published.get(1).playedAt()).isEqualTo(later);
        assertThat(published.get(1).skipped()).isTrue();
    }

    @Test
    void shouldRejectSyncBatchIfAnyEntryHasCompletedAndSkippedTrue() {
        UUID userId = UUID.randomUUID();
        SyncHistoryRequest invalid = new SyncHistoryRequest(List.of(
                new OfflineHistoryEntryRequest(
                        UUID.randomUUID(),
                        12_000,
                        true,
                        true,
                        Instant.parse("2026-12-26T10:00:00Z")
                )
        ));

        assertThatThrownBy(() -> service.syncOfflineHistory(userId, invalid))
                .isInstanceOf(BadRequestException.class);

        verifyNoInteractions(historyRepository, eventPublisher);
    }
}
