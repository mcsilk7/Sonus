package com.sonus.core.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyIterable;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.sonus.core.client.MediaEngineClient;
import com.sonus.core.client.dto.FastApiAlbumDetailResponseDto;
import com.sonus.core.client.dto.FastApiLyricsResponseDto;
import com.sonus.core.client.dto.FastApiSearchTrackDto;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.enums.SourceProvider;
import com.sonus.core.dto.explore.AlbumDetailResponse;
import com.sonus.core.dto.explore.LyricsResponse;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.TrackRepository;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

@ExtendWith(MockitoExtension.class)
class MetadataExploreServiceTest {

    @Mock
    private MediaEngineClient mediaEngineClient;
    @Mock
    private TrackRepository trackRepository;
    @Mock
    private LikedTrackRepository likedTrackRepository;

    private MetadataExploreService service;

    @BeforeEach
    void setUp() {
        service = new MetadataExploreService(mediaEngineClient, trackRepository, likedTrackRepository);
    }

    @Test
    void shouldFetchLyricsByExternalIdForYoutubeTrack() {
        UUID trackId = UUID.randomUUID();
        Track track = new Track(
                SourceProvider.YOUTUBE,
                "yt-abc123",
                "Get Lucky",
                "Daft Punk",
                "RAM",
                248_000,
                null,
                "https://www.youtube.com/watch?v=yt-abc123"
        );
        ReflectionTestUtils.setField(track, "id", trackId);

        when(trackRepository.findById(trackId)).thenReturn(Optional.of(track));
        when(mediaEngineClient.getLyrics("yt-abc123")).thenReturn(
                new FastApiLyricsResponseDto(
                        "yt-abc123",
                        true,
                        true,
                        "We're up all night",
                        List.of(new FastApiLyricsResponseDto.SyncedLyricLineDto(1500, 4000, "We're up all night")),
                        "Musixmatch"
                )
        );

        LyricsResponse result = service.getTrackLyrics(trackId);

        assertThat(result.trackId()).isEqualTo(trackId);
        assertThat(result.found()).isTrue();
        assertThat(result.hasTimestamps()).isTrue();
        assertThat(result.syncedLyrics()).hasSize(1);
        assertThat(result.syncedLyrics().get(0).startTimeMs()).isEqualTo(1500);
        verify(mediaEngineClient).getLyrics("yt-abc123");
    }

    @Test
    void shouldFallbackToMetadataSearchLyricsForLocalTrack() {
        UUID trackId = UUID.randomUUID();
        Track track = new Track(
                SourceProvider.LOCAL,
                "sha256-xyz",
                "Instant Crush",
                "Daft Punk",
                "RAM",
                337_000,
                null,
                null
        );
        ReflectionTestUtils.setField(track, "id", trackId);

        when(trackRepository.findById(trackId)).thenReturn(Optional.of(track));
        when(mediaEngineClient.searchLyricsByMetadata("Daft Punk", "Instant Crush")).thenReturn(
                new FastApiLyricsResponseDto("matched-id", true, false, "I didn't want to be the one", List.of(), "LyricFind")
        );

        LyricsResponse result = service.getTrackLyrics(trackId);

        assertThat(result.found()).isTrue();
        assertThat(result.plainLyrics()).contains("I didn't want");
        verify(mediaEngineClient).searchLyricsByMetadata("Daft Punk", "Instant Crush");
    }

    @Test
    void shouldEnrichAlbumTracksWithLocalSonusIdAndIsLiked() {
        UUID userId = UUID.randomUUID();
        UUID existingId = UUID.randomUUID();
        UUID newId = UUID.randomUUID();

        Track existingTrack = new Track(
                SourceProvider.YOUTUBE,
                "vid-1",
                "Track 1",
                "Daft Punk",
                "RAM",
                200_000,
                null,
                "https://www.youtube.com/watch?v=vid-1"
        );
        ReflectionTestUtils.setField(existingTrack, "id", existingId);

        when(mediaEngineClient.getAlbum("MPREb_RAM")).thenReturn(
                new FastApiAlbumDetailResponseDto(
                        "MPREb_RAM",
                        "RAM",
                        "Daft Punk",
                        "UC_DP",
                        "2013",
                        null,
                        2,
                        "7:00",
                        "https://img/ram.jpg",
                        List.of(
                                new FastApiSearchTrackDto(null, SourceProvider.YOUTUBE, "vid-1", "Track 1", "Daft Punk", "UC_DP", "RAM", "MPREb_RAM", 200_000, null, null),
                                new FastApiSearchTrackDto(null, SourceProvider.YOUTUBE, "vid-2", "Track 2", "Daft Punk", "UC_DP", "RAM", "MPREb_RAM", 220_000, null, null)
                        )
                )
        );
        when(trackRepository.findBySourceProviderAndExternalIdIn(eq(SourceProvider.YOUTUBE), anyCollection()))
                .thenReturn(List.of(existingTrack));
        when(trackRepository.saveAllAndFlush(anyIterable())).thenAnswer(invocation -> {
            List<Track> saved = invocation.getArgument(0);
            for (Track t : saved) {
                ReflectionTestUtils.setField(t, "id", newId);
            }
            return saved;
        });
        when(likedTrackRepository.findLikedTrackIds(eq(userId), anyCollection()))
                .thenReturn(Set.of(existingId));

        AlbumDetailResponse response = service.getAlbum(userId, "MPREb_RAM");

        assertThat(response.tracks()).hasSize(2);
        assertThat(response.tracks().get(0).sonusId()).isEqualTo(existingId);
        assertThat(response.tracks().get(0).isLiked()).isTrue();
        assertThat(response.tracks().get(1).sonusId()).isEqualTo(newId);
        assertThat(response.tracks().get(1).isLiked()).isFalse();
        assertThat(response.tracks().get(1).artistBrowseId()).isEqualTo("UC_DP");
    }
}
