package com.sonus.core.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyIterable;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.sonus.core.client.MediaEngineClient;
import com.sonus.core.client.dto.FastApiAlbumDetailResponseDto;
import com.sonus.core.client.dto.FastApiArtistDetailResponseDto;
import com.sonus.core.client.dto.FastApiExplorePlaylistDetailResponseDto;
import com.sonus.core.client.dto.FastApiLyricsResponseDto;
import com.sonus.core.client.dto.FastApiPopularPlaylistsResponseDto;
import com.sonus.core.client.dto.FastApiSearchTrackDto;
import com.sonus.core.domain.entity.Playlist;
import com.sonus.core.domain.entity.PlaylistTrack;
import com.sonus.core.domain.entity.SavedAlbum;
import com.sonus.core.domain.entity.SavedArtist;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.entity.User;
import com.sonus.core.domain.enums.SourceProvider;
import com.sonus.core.dto.explore.AlbumDetailResponse;
import com.sonus.core.dto.explore.ArtistDetailResponse;
import com.sonus.core.dto.explore.LyricsResponse;
import com.sonus.core.dto.explore.PopularPlaylistsResponse;
import com.sonus.core.dto.explore.SavedAlbumResponse;
import com.sonus.core.dto.explore.SavedArtistResponse;
import com.sonus.core.dto.explore.SaveExplorePlaylistRequest;
import com.sonus.core.dto.playlist.PlaylistDetailResponse;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.PlaylistRepository;
import com.sonus.core.repository.PlaylistTrackRepository;
import com.sonus.core.repository.SavedAlbumRepository;
import com.sonus.core.repository.SavedArtistRepository;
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
    @Mock
    private UserRepository userRepository;
    @Mock
    private PlaylistRepository playlistRepository;
    @Mock
    private PlaylistTrackRepository playlistTrackRepository;
    @Mock
    private SavedAlbumRepository savedAlbumRepository;
    @Mock
    private SavedArtistRepository savedArtistRepository;

    private MetadataExploreService service;

    @BeforeEach
    void setUp() {
        service = new MetadataExploreService(
                mediaEngineClient,
                trackRepository,
                likedTrackRepository,
                userRepository,
                playlistRepository,
                playlistTrackRepository,
                savedAlbumRepository,
                savedArtistRepository
        );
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

    @Test
    void shouldReturnArtistWithTopTracksAndBatchEnrichment() {
        UUID userId = UUID.randomUUID();
        UUID trackId = UUID.randomUUID();
        Track existing = new Track(
                SourceProvider.YOUTUBE,
                "v-top-1",
                "Get Lucky",
                "Daft Punk",
                "RAM",
                248_000,
                "https://img/gl.jpg",
                "https://www.youtube.com/watch?v=v-top-1"
        );
        ReflectionTestUtils.setField(existing, "id", trackId);

        when(mediaEngineClient.getArtist("UC_DP")).thenReturn(
                new FastApiArtistDetailResponseDto(
                        "UC_DP",
                        "Daft Punk",
                        "Electronic duo",
                        "5M",
                        "https://img/banner.jpg",
                        "https://img/banner.jpg",
                        List.of(new FastApiSearchTrackDto(
                                null, SourceProvider.YOUTUBE, "v-top-1", "Get Lucky", "Daft Punk",
                                "UC_DP", "RAM", "MPREb_RAM", 248_000, "https://img/gl.jpg", null
                        )),
                        List.of(),
                        List.of(),
                        List.of(),
                        List.of()
                )
        );
        when(trackRepository.findBySourceProviderAndExternalIdIn(eq(SourceProvider.YOUTUBE), anyCollection()))
                .thenReturn(List.of(existing));
        when(likedTrackRepository.findLikedTrackIds(eq(userId), anyCollection()))
                .thenReturn(Set.of(trackId));

        ArtistDetailResponse artist = service.getArtist(userId, "UC_DP");

        assertThat(artist.name()).isEqualTo("Daft Punk");
        assertThat(artist.topTracks()).hasSize(1);
        assertThat(artist.topSongs()).hasSize(1);
        assertThat(artist.topTracks().get(0).sonusId()).isEqualTo(trackId);
        assertThat(artist.topTracks().get(0).isLiked()).isTrue();
        assertThat(artist.topTracks().get(0).track().artistBrowseId()).isEqualTo("UC_DP");
    }

    @Test
    void shouldProxyPopularPlaylistsSections() {
        when(mediaEngineClient.getPopularPlaylists("PL")).thenReturn(
                new FastApiPopularPlaylistsResponseDto(
                        "PL",
                        List.of(new FastApiPopularPlaylistsResponseDto.PopularPlaylistSectionDto(
                                "top-charts",
                                "Top w Polsce",
                                "Najpopularniejsze listy",
                                List.of(new FastApiPopularPlaylistsResponseDto.PopularPlaylistItemDto(
                                        "PL_TOP_PL", "Top 100 Polska", "Hity", "YouTube Music",
                                        "https://img/top.jpg", 100, "Top PL"
                                ))
                        ))
                )
        );

        PopularPlaylistsResponse resp = service.getPopularPlaylists("pl");

        assertThat(resp.country()).isEqualTo("PL");
        assertThat(resp.sections()).hasSize(1);
        assertThat(resp.sections().get(0).playlists().get(0).playlistId()).isEqualTo("PL_TOP_PL");
    }

    @Test
    void shouldSaveExplorePlaylistIntoUserLibraryWithoutNPlusOne() {
        UUID userId = UUID.randomUUID();
        UUID playlistUuid = UUID.randomUUID();
        UUID existingTrackId = UUID.randomUUID();
        UUID newTrackId = UUID.randomUUID();

        User owner = new User("user@sonus.app", "sonus_fan", "hashed");
        ReflectionTestUtils.setField(owner, "id", userId);

        Track existingTrack = new Track(
                SourceProvider.YOUTUBE,
                "vid-1",
                "Szampan",
                "sanah",
                "Królowa dram",
                202_000,
                "https://img/s.jpg",
                "https://www.youtube.com/watch?v=vid-1"
        );
        ReflectionTestUtils.setField(existingTrack, "id", existingTrackId);

        when(userRepository.findById(userId)).thenReturn(Optional.of(owner));
        when(mediaEngineClient.getExplorePlaylist("PL_TOP_PL", 50)).thenReturn(
                new FastApiExplorePlaylistDetailResponseDto(
                        "PL_TOP_PL",
                        "Top 100 Polska",
                        "Polskie hity",
                        "YouTube Music",
                        "https://img/top.jpg",
                        2,
                        List.of(
                                new FastApiSearchTrackDto(null, SourceProvider.YOUTUBE, "vid-1", "Szampan", "sanah", "UC_S", "Królowa dram", "MPREb_1", 202_000, "https://img/s.jpg", null),
                                new FastApiSearchTrackDto(null, SourceProvider.YOUTUBE, "vid-2", "Ale jazz!", "sanah", "UC_S", "Irenka", "MPREb_2", 190_000, "https://img/s2.jpg", null)
                        )
                )
        );
        when(trackRepository.findBySourceProviderAndExternalIdIn(eq(SourceProvider.YOUTUBE), anyCollection()))
                .thenReturn(List.of(existingTrack));
        when(trackRepository.saveAllAndFlush(anyIterable())).thenAnswer(invocation -> {
            List<Track> saved = invocation.getArgument(0);
            for (Track t : saved) {
                ReflectionTestUtils.setField(t, "id", newTrackId);
            }
            return saved;
        });
        when(playlistRepository.save(any(Playlist.class))).thenAnswer(invocation -> {
            Playlist p = invocation.getArgument(0);
            ReflectionTestUtils.setField(p, "id", playlistUuid);
            ReflectionTestUtils.setField(p, "createdAt", Instant.now());
            ReflectionTestUtils.setField(p, "updatedAt", Instant.now());
            return p;
        });
        when(playlistTrackRepository.saveAll(anyIterable())).thenAnswer(invocation -> {
            List<PlaylistTrack> items = invocation.getArgument(0);
            for (PlaylistTrack pt : items) {
                ReflectionTestUtils.setField(pt, "addedAt", Instant.now());
            }
            return items;
        });
        when(likedTrackRepository.findLikedTrackIds(eq(userId), anyCollection()))
                .thenReturn(Set.of(existingTrackId));

        PlaylistDetailResponse saved = service.saveExplorePlaylist(
                userId,
                "PL_TOP_PL",
                new SaveExplorePlaylistRequest("Moje Top PL", null, false, 50)
        );

        assertThat(saved.id()).isEqualTo(playlistUuid);
        assertThat(saved.name()).isEqualTo("Moje Top PL");
        assertThat(saved.tracks()).hasSize(2);
        assertThat(saved.tracks().get(0).position()).isEqualTo(0);
        assertThat(saved.tracks().get(0).track().liked()).isTrue();
        assertThat(saved.tracks().get(1).position()).isEqualTo(1);
        assertThat(saved.tracks().get(1).track().id()).isEqualTo(newTrackId);
    }

    @Test
    void shouldSaveAndListUserAlbums() {
        UUID userId = UUID.randomUUID();
        UUID savedAlbumId = UUID.randomUUID();
        UUID trackId = UUID.randomUUID();

        User owner = new User("user@sonus.app", "sonus_fan", "hashed");
        ReflectionTestUtils.setField(owner, "id", userId);

        when(userRepository.findById(userId)).thenReturn(Optional.of(owner));
        when(mediaEngineClient.getAlbum("MPREb_RAM")).thenReturn(
                new FastApiAlbumDetailResponseDto(
                        "MPREb_RAM",
                        "Random Access Memories",
                        "Daft Punk",
                        "UC_DP",
                        "2013",
                        null,
                        13,
                        "74:24",
                        "https://img/ram.jpg",
                        List.of(new FastApiSearchTrackDto(
                                null, SourceProvider.YOUTUBE, "vid-ram-1", "Give Life Back to Music",
                                "Daft Punk", "UC_DP", "Random Access Memories", "MPREb_RAM", 275_000,
                                "https://img/ram.jpg", null
                        ))
                )
        );
        when(trackRepository.findBySourceProviderAndExternalIdIn(eq(SourceProvider.YOUTUBE), anyCollection()))
                .thenReturn(List.of());
        when(trackRepository.saveAllAndFlush(anyIterable())).thenAnswer(invocation -> {
            List<Track> savedTracks = invocation.getArgument(0);
            for (Track t : savedTracks) {
                ReflectionTestUtils.setField(t, "id", trackId);
            }
            return savedTracks;
        });
        when(savedAlbumRepository.findByUserIdAndBrowseId(userId, "MPREb_RAM")).thenReturn(Optional.empty());
        when(savedAlbumRepository.save(any(SavedAlbum.class))).thenAnswer(invocation -> {
            SavedAlbum album = invocation.getArgument(0);
            ReflectionTestUtils.setField(album, "id", savedAlbumId);
            ReflectionTestUtils.setField(album, "savedAt", Instant.now());
            return album;
        });

        SavedAlbumResponse result = service.saveAlbum(userId, "MPREb_RAM");

        assertThat(result.id()).isEqualTo(savedAlbumId);
        assertThat(result.browseId()).isEqualTo("MPREb_RAM");
        assertThat(result.title()).isEqualTo("Random Access Memories");
        assertThat(result.artist()).isEqualTo("Daft Punk");
        assertThat(result.year()).isEqualTo("2013");
        assertThat(result.trackCount()).isEqualTo(13);
    }

    @Test
    void shouldSaveUserArtist() {
        UUID userId = UUID.randomUUID();
        UUID savedArtistId = UUID.randomUUID();

        User owner = new User("user@sonus.app", "sonus_fan", "hashed");
        ReflectionTestUtils.setField(owner, "id", userId);

        when(userRepository.findById(userId)).thenReturn(Optional.of(owner));
        when(mediaEngineClient.getArtist("UC_DP")).thenReturn(
                new FastApiArtistDetailResponseDto(
                        "UC_DP",
                        "Daft Punk",
                        "Electronic duo",
                        "5M",
                        "https://img/banner.jpg",
                        "https://img/thumb.jpg",
                        List.of(),
                        List.of(),
                        List.of(),
                        List.of(),
                        List.of()
                )
        );
        when(savedArtistRepository.findByUserIdAndBrowseId(userId, "UC_DP")).thenReturn(Optional.empty());
        when(savedArtistRepository.save(any(SavedArtist.class))).thenAnswer(invocation -> {
            SavedArtist artist = invocation.getArgument(0);
            ReflectionTestUtils.setField(artist, "id", savedArtistId);
            return artist;
        });

        SavedArtistResponse saved = service.saveArtist(userId, "UC_DP");

        assertThat(saved.id()).isEqualTo(savedArtistId);
        assertThat(saved.browseId()).isEqualTo("UC_DP");
        assertThat(saved.name()).isEqualTo("Daft Punk");
        assertThat(saved.subscribers()).isEqualTo("5M");
    }
}
