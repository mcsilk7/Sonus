package com.sonus.core.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.sonus.core.client.MediaEngineClient;
import com.sonus.core.client.dto.FastApiPresignResponseDto;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.enums.SourceProvider;
import com.sonus.core.dto.playback.DownloadResponse;
import com.sonus.core.dto.playback.PlaybackMode;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.security.JwtService;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

@ExtendWith(MockitoExtension.class)
class PlaybackServiceTest {

    @Mock
    private TrackRepository trackRepository;
    @Mock
    private MediaEngineClient mediaEngineClient;
    @Mock
    private JwtService jwtService;

    private PlaybackService playbackService;

    @BeforeEach
    void setUp() {
        playbackService = new PlaybackService(trackRepository, mediaEngineClient, jwtService);
    }

    @Test
    void shouldResolvePresignedDownloadForCachedTrack() {
        UUID userId = UUID.randomUUID();
        UUID trackId = UUID.randomUUID();

        Track track = new Track(
                SourceProvider.YOUTUBE,
                "abc123",
                "Cached Track",
                "Artist",
                null,
                210_000,
                "https://img.example/cover.jpg",
                "https://youtube.com/watch?v=abc123"
        );
        ReflectionTestUtils.setField(track, "id", trackId);
        track.setCached(true);
        track.setStorageKey("tracks/abc123.webm");
        track.setMimeType("audio/webm");
        track.setFileSizeBytes(4_567_890L);

        when(trackRepository.findById(trackId)).thenReturn(Optional.of(track));
        when(mediaEngineClient.getPresignedUrl(trackId)).thenReturn(
                new FastApiPresignResponseDto(
                        trackId,
                        "http://localhost:9000/sonus-audio/tracks/abc123.webm?sig=xyz",
                        "tracks/abc123.webm",
                        "audio/webm",
                        3600
                )
        );

        DownloadResponse response = playbackService.resolveDownload(userId, trackId);

        assertThat(response.trackId()).isEqualTo(trackId);
        assertThat(response.mode()).isEqualTo(PlaybackMode.PRESIGNED_URL);
        assertThat(response.downloadUrl()).startsWith("http://localhost:9000/sonus-audio/");
        assertThat(response.fileSizeBytes()).isEqualTo(4_567_890L);
        assertThat(response.mimeType()).isEqualTo("audio/webm");
        assertThat(response.coverUrl()).isEqualTo("https://img.example/cover.jpg");
        assertThat(response.suggestedFileName()).isEqualTo(trackId + ".webm");
        assertThat(response.cached()).isTrue();
        assertThat(response.expiresInSeconds()).isEqualTo(3600);
        verifyNoInteractions(jwtService);
    }

    @Test
    void shouldResolveProxyStreamDownloadForUncachedRemoteTrack() {
        UUID userId = UUID.randomUUID();
        UUID trackId = UUID.randomUUID();

        Track track = new Track(
                SourceProvider.SOUNDCLOUD,
                "sc-999",
                "Uncached Track",
                "DJ",
                null,
                195_000,
                null,
                "https://soundcloud.com/dj/track"
        );
        ReflectionTestUtils.setField(track, "id", trackId);
        track.setCached(false);
        track.setMimeType("audio/mpeg");

        when(trackRepository.findById(trackId)).thenReturn(Optional.of(track));
        when(jwtService.generateStreamToken(userId, trackId)).thenReturn("signed-stream-jwt");

        DownloadResponse response = playbackService.resolveDownload(userId, trackId);

        assertThat(response.mode()).isEqualTo(PlaybackMode.PROXY_STREAM);
        assertThat(response.downloadUrl())
                .isEqualTo("/api/v1/tracks/" + trackId + "/stream?streamToken=signed-stream-jwt");
        assertThat(response.mimeType()).isEqualTo("audio/mpeg");
        assertThat(response.suggestedFileName()).isEqualTo(trackId + ".mp3");
        assertThat(response.cached()).isFalse();
        assertThat(response.expiresInSeconds()).isPositive();
        verify(jwtService).generateStreamToken(userId, trackId);
        verifyNoInteractions(mediaEngineClient);
    }

    @Test
    void shouldThrowNotFoundWhenDownloadTrackMissing() {
        UUID userId = UUID.randomUUID();
        UUID trackId = UUID.randomUUID();
        when(trackRepository.findById(trackId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> playbackService.resolveDownload(userId, trackId))
                .isInstanceOf(ResourceNotFoundException.class);
    }
}
