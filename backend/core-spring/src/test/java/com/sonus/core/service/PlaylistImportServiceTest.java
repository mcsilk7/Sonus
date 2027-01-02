package com.sonus.core.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.sonus.core.config.SonusProperties;
import com.sonus.core.domain.entity.Playlist;
import com.sonus.core.domain.entity.PlaylistTrack;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.entity.User;
import com.sonus.core.domain.enums.SourceProvider;
import com.sonus.core.dto.playlist.PlaylistDetailResponse;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportCompleteCallbackRequest;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportJobResponse;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportJobStatus;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportProgressCallbackRequest;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ImportStartResponse;
import com.sonus.core.dto.playlist.PlaylistImportDtos.MatchedTrackCallbackDto;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedPlaylistFile;
import com.sonus.core.dto.playlist.PlaylistImportDtos.UnmatchedReason;
import com.sonus.core.dto.playlist.PlaylistImportDtos.UnmatchedTrackDto;
import com.sonus.core.dto.playlist.PlaylistTrackItemResponse;
import com.sonus.core.dto.track.TrackResponse;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.exception.ForbiddenException;
import com.sonus.core.repository.PlaylistRepository;
import com.sonus.core.repository.PlaylistTrackRepository;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.repository.UserRepository;
import com.sonus.core.service.PlaylistImportService.ExportedPlaylistFile;
import com.sonus.core.service.playlistimport.CsvPlaylistParser;
import com.sonus.core.service.playlistimport.JsonPlaylistParser;
import com.sonus.core.service.playlistimport.M3uPlaylistParser;
import com.sonus.core.service.playlistimport.PlaylistFileParser;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.connection.stream.RecordId;
import org.springframework.data.redis.connection.stream.StringRecord;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.core.ZSetOperations;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;

class PlaylistImportServiceTest {

    private Map<String, String> kvStore;
    private Map<String, TreeMap<Double, List<String>>> zsetStore;
    private List<StringRecord> publishedRecords;

    private PlaylistFileParser fileParser;
    private PlaylistService playlistService;
    private PlaylistRepository playlistRepository;
    private PlaylistTrackRepository playlistTrackRepository;
    private TrackRepository trackRepository;
    private UserRepository userRepository;
    private SimpMessagingTemplate messagingTemplate;
    private PlaylistImportService importService;

    @SuppressWarnings({"unchecked", "rawtypes"})
    @BeforeEach
    void setUp() {
        kvStore = new ConcurrentHashMap<>();
        zsetStore = new ConcurrentHashMap<>();
        publishedRecords = new ArrayList<>();

        ObjectMapper mapper = new ObjectMapper().registerModule(new JavaTimeModule());
        fileParser = new PlaylistFileParser(
                new CsvPlaylistParser(),
                new M3uPlaylistParser(),
                new JsonPlaylistParser(mapper)
        );

        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        ZSetOperations<String, String> zsetOps = mock(ZSetOperations.class);
        StreamOperations streamOps = mock(StreamOperations.class);

        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        when(redisTemplate.opsForZSet()).thenReturn(zsetOps);
        when(redisTemplate.opsForStream()).thenReturn(streamOps);

        when(valueOps.get(anyString())).thenAnswer(inv -> kvStore.get(inv.getArgument(0)));
        doAnswer(inv -> {
            kvStore.put(inv.getArgument(0), inv.getArgument(1));
            return null;
        }).when(valueOps).set(anyString(), anyString(), any(Duration.class));
        when(redisTemplate.delete(anyString())).thenAnswer(inv -> kvStore.remove(inv.getArgument(0)) != null);
        when(redisTemplate.expire(anyString(), any(Duration.class))).thenReturn(true);

        when(zsetOps.add(anyString(), anyString(), anyDouble())).thenAnswer(inv -> {
            String key = inv.getArgument(0);
            String val = inv.getArgument(1);
            double score = inv.getArgument(2);
            zsetStore.computeIfAbsent(key, k -> new TreeMap<>())
                    .computeIfAbsent(score, s -> new ArrayList<>())
                    .add(val);
            return true;
        });
        when(zsetOps.removeRange(anyString(), anyLong(), anyLong())).thenReturn(0L);
        when(zsetOps.reverseRange(anyString(), anyLong(), anyLong())).thenAnswer(inv -> {
            String key = inv.getArgument(0);
            TreeMap<Double, List<String>> map = zsetStore.get(key);
            if (map == null) {
                return Set.of();
            }
            Set<String> reversed = new LinkedHashSet<>();
            for (List<String> bucket : map.descendingMap().values()) {
                for (int i = bucket.size() - 1; i >= 0; i--) {
                    reversed.add(bucket.get(i));
                }
            }
            return reversed;
        });

        when(streamOps.add(any(StringRecord.class))).thenAnswer(inv -> {
            StringRecord record = inv.getArgument(0);
            publishedRecords.add(record);
            return RecordId.of("1700000000000-0");
        });

        playlistService = mock(PlaylistService.class);
        playlistRepository = mock(PlaylistRepository.class);
        playlistTrackRepository = mock(PlaylistTrackRepository.class);
        trackRepository = mock(TrackRepository.class);
        userRepository = mock(UserRepository.class);
        messagingTemplate = mock(SimpMessagingTemplate.class);

        SonusProperties props = new SonusProperties(
                new SonusProperties.Jwt("secret", 900_000L, 2_592_000_000L),
                new SonusProperties.MediaService("http://localhost:8000", "internal-key"),
                new SonusProperties.Redis("sonus:events", "sonus:playlist-imports"),
                new SonusProperties.Cors(List.of("http://localhost:5173")),
                new SonusProperties.PlaylistImport(5L * 1024 * 1024, 5, 24)
        );

        importService = new PlaylistImportService(
                redisTemplate,
                mapper,
                fileParser,
                playlistService,
                playlistRepository,
                playlistTrackRepository,
                trackRepository,
                userRepository,
                messagingTemplate,
                props
        );
    }

    @Test
    void startImportQueuesJobEnforcesOwnershipAndCompletesPreservingOrderAndDedup() {
        UUID userId = UUID.randomUUID();
        UUID otherUserId = UUID.randomUUID();

        String csv = "title,artist\nTrack One,Artist A\nTrack Two,Artist B\nMissing Song,Ghost\n";
        MockMultipartFile file = new MockMultipartFile(
                "file",
                "my_favorites.csv",
                "text/csv",
                csv.getBytes(StandardCharsets.UTF_8)
        );

        ImportStartResponse started = importService.startImport(userId, file, null, null, true);

        assertThat(started.status()).isEqualTo(ImportJobStatus.QUEUED);
        assertThat(started.totalTracks()).isEqualTo(3);
        assertThat(started.playlistName()).isEqualTo("my favorites");
        assertThat(publishedRecords).hasSize(1);
        assertThat(publishedRecords.get(0).getStream()).isEqualTo("sonus:playlist-imports");
        assertThat(publishedRecords.get(0).getValue().get("jobId")).isEqualTo(started.jobId().toString());
        assertThat(publishedRecords.get(0).getValue().get("includeSoundCloudFallback")).isEqualTo("true");
        assertThat(kvStore).containsKey(PlaylistImportService.tracksKey(started.jobId()));

        // Ownership enforcement
        assertThatThrownBy(() -> importService.getImportJob(otherUserId, started.jobId()))
                .isInstanceOf(ForbiddenException.class);

        // Progress callback updates Redis + sends STOMP notification
        ImportJobResponse progress = importService.reportProgress(
                started.jobId(),
                new ImportProgressCallbackRequest(2, 2, 0)
        );
        assertThat(progress.status()).isEqualTo(ImportJobStatus.PROCESSING);
        assertThat(progress.processedCount()).isEqualTo(2);

        // Prepare mocks for completion
        User owner = new User("u@sonus.app", "owner", "hash");
        ReflectionTestUtils.setField(owner, "id", userId);
        when(userRepository.findById(userId)).thenReturn(Optional.of(owner));

        UUID newPlaylistId = UUID.randomUUID();
        when(playlistRepository.save(any(Playlist.class))).thenAnswer(inv -> {
            Playlist p = inv.getArgument(0);
            ReflectionTestUtils.setField(p, "id", newPlaylistId);
            return p;
        });
        when(playlistTrackRepository.findByPlaylistIdWithTrackOrderByPositionAsc(newPlaylistId)).thenReturn(List.of());

        UUID existingTrackId = UUID.randomUUID();
        Track localTrack = new Track(SourceProvider.LOCAL, "local-1", "Track One", "Artist A", null, 200_000, null, null);
        ReflectionTestUtils.setField(localTrack, "id", existingTrackId);
        when(trackRepository.findById(existingTrackId)).thenReturn(Optional.of(localTrack));

        UUID newYtTrackId = UUID.randomUUID();
        when(trackRepository.findBySourceProviderAndExternalId(SourceProvider.YOUTUBE, "yt-abc"))
                .thenReturn(Optional.empty());
        when(trackRepository.save(any(Track.class))).thenAnswer(inv -> {
            Track t = inv.getArgument(0);
            ReflectionTestUtils.setField(t, "id", newYtTrackId);
            return t;
        });

        // Deliberately send matchedTracks out of order + with a duplicate trackId to verify sorting & dedup
        ImportCompleteCallbackRequest completeReq = new ImportCompleteCallbackRequest(
                ImportJobStatus.COMPLETED,
                List.of(
                        new MatchedTrackCallbackDto(1, null, SourceProvider.YOUTUBE, "yt-abc", "Track Two", "Artist B", "Alb", 180_000, "https://img", "https://yt"),
                        new MatchedTrackCallbackDto(0, existingTrackId, SourceProvider.LOCAL, "local-1", "Track One", "Artist A", null, 200_000, null, null),
                        new MatchedTrackCallbackDto(2, existingTrackId, SourceProvider.LOCAL, "local-1", "Track One", "Artist A", null, 200_000, null, null)
                ),
                List.of(new UnmatchedTrackDto(2, "Missing Song", "Ghost", null, UnmatchedReason.NOT_FOUND)),
                null
        );

        ImportJobResponse completed = importService.completeImport(started.jobId(), completeReq);

        assertThat(completed.status()).isEqualTo(ImportJobStatus.COMPLETED);
        assertThat(completed.playlistId()).isEqualTo(newPlaylistId);
        assertThat(completed.unmatchedCount()).isEqualTo(1);
        assertThat(completed.unmatchedTracks()).hasSize(1);
        assertThat(kvStore).doesNotContainKey(PlaylistImportService.tracksKey(started.jobId()));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<PlaylistTrack>> savedCaptor = ArgumentCaptor.forClass(List.class);
        verify(playlistTrackRepository).saveAll(savedCaptor.capture());
        List<PlaylistTrack> savedTracks = savedCaptor.getValue();
        assertThat(savedTracks).hasSize(2);
        assertThat(savedTracks.get(0).getTrack().getId()).isEqualTo(existingTrackId);
        assertThat(savedTracks.get(0).getPosition()).isEqualTo(0);
        assertThat(savedTracks.get(1).getTrack().getId()).isEqualTo(newYtTrackId);
        assertThat(savedTracks.get(1).getPosition()).isEqualTo(1);

        // User history returns job
        List<ImportJobResponse> history = importService.listUserImports(userId);
        assertThat(history).hasSize(1);
        assertThat(history.get(0).jobId()).isEqualTo(started.jobId());

        // STOMP notified on QUEUED, PROCESSING, COMPLETED
        verify(messagingTemplate, times(3))
                .convertAndSendToUser(eq(userId.toString()), eq(PlaylistImportService.STOMP_DEST_IMPORTS), any());
    }

    @Test
    void appendToExistingPlaylistPreservesPositionsAndSkipsExistingSonusIds() {
        UUID userId = UUID.randomUUID();
        UUID targetPlaylistId = UUID.randomUUID();

        User owner = new User("owner@sonus.app", "owner", "hash");
        ReflectionTestUtils.setField(owner, "id", userId);
        Playlist existingPlaylist = new Playlist(owner, "Existing Mix", "desc", null, false);
        ReflectionTestUtils.setField(existingPlaylist, "id", targetPlaylistId);
        when(playlistRepository.findWithUserById(targetPlaylistId)).thenReturn(Optional.of(existingPlaylist));

        UUID alreadyInPlaylistTrackId = UUID.randomUUID();
        Track tAlready = new Track(SourceProvider.LOCAL, "loc-1", "Already Here", "Artist 1", null, 190_000, null, null);
        ReflectionTestUtils.setField(tAlready, "id", alreadyInPlaylistTrackId);
        PlaylistTrack existingPt = new PlaylistTrack(existingPlaylist, tAlready, 4);
        when(playlistTrackRepository.findByPlaylistIdWithTrackOrderByPositionAsc(targetPlaylistId))
                .thenReturn(List.of(existingPt));

        UUID brandNewTrackId = UUID.randomUUID();
        Track tNew = new Track(SourceProvider.YOUTUBE, "yt-new", "Fresh Song", "Artist 2", null, 210_000, null, null);
        ReflectionTestUtils.setField(tNew, "id", brandNewTrackId);
        when(trackRepository.findById(alreadyInPlaylistTrackId)).thenReturn(Optional.of(tAlready));
        when(trackRepository.findById(brandNewTrackId)).thenReturn(Optional.of(tNew));

        MockMultipartFile file = new MockMultipartFile(
                "file",
                "append.json",
                "application/json",
                "[{\"title\":\"Already Here\",\"artist\":\"Artist 1\"},{\"title\":\"Fresh Song\",\"artist\":\"Artist 2\"}]"
                        .getBytes(StandardCharsets.UTF_8)
        );

        ImportStartResponse started = importService.startImport(userId, file, null, targetPlaylistId, false);
        assertThat(started.playlistName()).isEqualTo("Existing Mix");
        assertThat(started.targetPlaylistId()).isEqualTo(targetPlaylistId);

        ImportJobResponse done = importService.completeImport(
                started.jobId(),
                new ImportCompleteCallbackRequest(
                        ImportJobStatus.COMPLETED,
                        List.of(
                                new MatchedTrackCallbackDto(0, alreadyInPlaylistTrackId, SourceProvider.LOCAL, "loc-1", "Already Here", "Artist 1", null, 190_000, null, null),
                                new MatchedTrackCallbackDto(1, brandNewTrackId, SourceProvider.YOUTUBE, "yt-new", "Fresh Song", "Artist 2", null, 210_000, null, null)
                        ),
                        List.of(),
                        null
                )
        );

        assertThat(done.status()).isEqualTo(ImportJobStatus.COMPLETED);
        assertThat(done.playlistId()).isEqualTo(targetPlaylistId);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<PlaylistTrack>> savedCaptor = ArgumentCaptor.forClass(List.class);
        verify(playlistTrackRepository).saveAll(savedCaptor.capture());
        List<PlaylistTrack> appended = savedCaptor.getValue();
        assertThat(appended).hasSize(1);
        assertThat(appended.get(0).getTrack().getId()).isEqualTo(brandNewTrackId);
        assertThat(appended.get(0).getPosition()).isEqualTo(5);
    }

    @Test
    void rejectsPlaylistExceedingConfiguredMaxTracks() {
        UUID userId = UUID.randomUUID();
        // Configured maxTracks in setUp() is 5
        String csv = "title,artist\nT1,A1\nT2,A2\nT3,A3\nT4,A4\nT5,A5\nT6,A6\n";
        MockMultipartFile file = new MockMultipartFile(
                "file",
                "too_many.csv",
                "text/csv",
                csv.getBytes(StandardCharsets.UTF_8)
        );

        assertThatThrownBy(() -> importService.startImport(userId, file, "Big", null, false))
                .isInstanceOf(BadRequestException.class)
                .hasMessageContaining("exceeds the limit of 5");
    }

    @Test
    void exportJsonAndM3uRoundTripThroughParsers() {
        UUID userId = UUID.randomUUID();
        UUID playlistId = UUID.randomUUID();
        Instant now = Instant.now();

        TrackResponse t1 = new TrackResponse(
                UUID.randomUUID(), SourceProvider.YOUTUBE, "vid1",
                "Get Lucky", "Daft Punk", "RAM", 248_000, null, null, false, false, now, null, null
        );
        TrackResponse t2 = new TrackResponse(
                UUID.randomUUID(), SourceProvider.LOCAL, "loc2",
                "Nightcall", "Kavinsky", "OutRun", 258_000, null, null, true, true, now, null, null
        );

        PlaylistDetailResponse detail = new PlaylistDetailResponse(
                playlistId,
                userId,
                "tester",
                "My Synth Mix",
                "Night drive",
                null,
                false,
                List.of(
                        new PlaylistTrackItemResponse(0, now, t1),
                        new PlaylistTrackItemResponse(1, now, t2)
                ),
                now,
                now
        );
        when(playlistService.getPlaylistDetail(userId, playlistId)).thenReturn(detail);

        ExportedPlaylistFile jsonExport = importService.exportPlaylist(userId, playlistId, "json");
        assertThat(jsonExport.fileName()).isEqualTo("My_Synth_Mix.json");
        ParsedPlaylistFile reparsedJson = fileParser.parse(jsonExport.fileName(), jsonExport.content());
        assertThat(reparsedJson.suggestedName()).isEqualTo("My Synth Mix");
        assertThat(reparsedJson.tracks()).hasSize(2);
        assertThat(reparsedJson.tracks().get(0).title()).isEqualTo("Get Lucky");
        assertThat(reparsedJson.tracks().get(0).durationMs()).isEqualTo(248_000);
        assertThat(reparsedJson.tracks().get(1).artist()).isEqualTo("Kavinsky");

        ExportedPlaylistFile m3uExport = importService.exportPlaylist(userId, playlistId, "m3u");
        assertThat(m3uExport.fileName()).isEqualTo("My_Synth_Mix.m3u8");
        ParsedPlaylistFile reparsedM3u = fileParser.parse(m3uExport.fileName(), m3uExport.content());
        assertThat(reparsedM3u.suggestedName()).isEqualTo("My Synth Mix");
        assertThat(reparsedM3u.tracks()).hasSize(2);
        assertThat(reparsedM3u.tracks().get(0).artist()).isEqualTo("Daft Punk");
        assertThat(reparsedM3u.tracks().get(0).title()).isEqualTo("Get Lucky");
        assertThat(reparsedM3u.tracks().get(0).durationMs()).isEqualTo(248_000);
        assertThat(reparsedM3u.tracks().get(1).title()).isEqualTo("Nightcall");
    }
}
