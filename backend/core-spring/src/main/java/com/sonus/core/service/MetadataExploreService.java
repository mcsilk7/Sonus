package com.sonus.core.service;

import com.sonus.core.client.MediaEngineClient;
import com.sonus.core.client.dto.FastApiAlbumDetailResponseDto;
import com.sonus.core.client.dto.FastApiArtistDetailResponseDto;
import com.sonus.core.client.dto.FastApiExploreChartsResponseDto;
import com.sonus.core.client.dto.FastApiExplorePlaylistDetailResponseDto;
import com.sonus.core.client.dto.FastApiLyricsResponseDto;
import com.sonus.core.client.dto.FastApiMoodCategoriesResponseDto;
import com.sonus.core.client.dto.FastApiMoodPlaylistsResponseDto;
import com.sonus.core.client.dto.FastApiPopularPlaylistsResponseDto;
import com.sonus.core.client.dto.FastApiSearchSuggestionsResponseDto;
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
import com.sonus.core.dto.explore.EnrichedTrackItem;
import com.sonus.core.dto.explore.ExploreChartsResponse;
import com.sonus.core.dto.explore.ExplorePlaylistDetailResponse;
import com.sonus.core.dto.explore.LyricsResponse;
import com.sonus.core.dto.explore.MoodCategoriesResponse;
import com.sonus.core.dto.explore.MoodPlaylistsResponse;
import com.sonus.core.dto.explore.PopularPlaylistsResponse;
import com.sonus.core.dto.explore.SavedAlbumResponse;
import com.sonus.core.dto.explore.SavedArtistResponse;
import com.sonus.core.dto.explore.SaveExplorePlaylistRequest;
import com.sonus.core.dto.explore.SearchSuggestionsResponse;
import com.sonus.core.dto.playlist.PlaylistDetailResponse;
import com.sonus.core.dto.playlist.PlaylistTrackItemResponse;
import com.sonus.core.dto.track.TrackResponse;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.PlaylistRepository;
import com.sonus.core.repository.PlaylistTrackRepository;
import com.sonus.core.repository.SavedAlbumRepository;
import com.sonus.core.repository.SavedArtistRepository;
import com.sonus.core.repository.TrackRepository;
import com.sonus.core.repository.UserRepository;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MetadataExploreService {

    private final MediaEngineClient mediaEngineClient;
    private final TrackRepository trackRepository;
    private final LikedTrackRepository likedTrackRepository;
    private final UserRepository userRepository;
    private final PlaylistRepository playlistRepository;
    private final PlaylistTrackRepository playlistTrackRepository;
    private final SavedAlbumRepository savedAlbumRepository;
    private final SavedArtistRepository savedArtistRepository;

    public MetadataExploreService(
            MediaEngineClient mediaEngineClient,
            TrackRepository trackRepository,
            LikedTrackRepository likedTrackRepository,
            UserRepository userRepository,
            PlaylistRepository playlistRepository,
            PlaylistTrackRepository playlistTrackRepository,
            SavedAlbumRepository savedAlbumRepository,
            SavedArtistRepository savedArtistRepository
    ) {
        this.mediaEngineClient = mediaEngineClient;
        this.trackRepository = trackRepository;
        this.likedTrackRepository = likedTrackRepository;
        this.userRepository = userRepository;
        this.playlistRepository = playlistRepository;
        this.playlistTrackRepository = playlistTrackRepository;
        this.savedAlbumRepository = savedAlbumRepository;
        this.savedArtistRepository = savedArtistRepository;
    }

    @Transactional(readOnly = true)
    public LyricsResponse getTrackLyrics(UUID trackId) {
        Track track = trackRepository.findById(trackId)
                .orElseThrow(() -> new ResourceNotFoundException("Track not found: " + trackId));

        FastApiLyricsResponseDto upstream;
        if (track.getSourceProvider() == SourceProvider.YOUTUBE
                && track.getExternalId() != null
                && !track.getExternalId().isBlank()) {
            upstream = mediaEngineClient.getLyrics(track.getExternalId());
        } else {
            upstream = mediaEngineClient.searchLyricsByMetadata(track.getArtist(), track.getTitle());
        }

        List<LyricsResponse.SyncedLyricLine> synced = upstream.syncedLyrics() == null
                ? List.of()
                : upstream.syncedLyrics().stream()
                .map(line -> new LyricsResponse.SyncedLyricLine(
                        line.startTimeMs(),
                        line.endTimeMs(),
                        line.text()
                ))
                .toList();

        return new LyricsResponse(
                trackId,
                upstream.externalId(),
                upstream.found(),
                upstream.hasTimestamps(),
                upstream.plainLyrics(),
                synced,
                upstream.source()
        );
    }

    public SearchSuggestionsResponse getSearchSuggestions(String query) {
        if (query == null || query.isBlank()) {
            return new SearchSuggestionsResponse("", List.of());
        }
        FastApiSearchSuggestionsResponseDto upstream = mediaEngineClient.getSearchSuggestions(query.trim());
        return new SearchSuggestionsResponse(
                upstream.query() != null ? upstream.query() : query.trim(),
                upstream.suggestions() != null ? upstream.suggestions() : List.of()
        );
    }

    @Transactional
    public ArtistDetailResponse getArtist(UUID userId, String browseId) {
        if (browseId == null || browseId.isBlank()) {
            throw new BadRequestException("browseId must not be blank");
        }
        FastApiArtistDetailResponseDto upstream = mediaEngineClient.getArtist(browseId.trim());

        List<FastApiSearchTrackDto> rawTopTracks = upstream.topTracks() != null && !upstream.topTracks().isEmpty()
                ? upstream.topTracks()
                : (upstream.topSongs() != null ? upstream.topSongs() : List.of());

        List<EnrichedTrackItem> topSongs = enrichTrackList(
                userId,
                rawTopTracks,
                Collections.emptyMap()
        );

        List<ArtistDetailResponse.ArtistAlbumItem> albums = upstream.albums() == null
                ? List.of()
                : upstream.albums().stream()
                .map(a -> new ArtistDetailResponse.ArtistAlbumItem(
                        a.browseId(), a.title(), a.year(), a.thumbnailUrl(), a.type()
                ))
                .toList();

        List<ArtistDetailResponse.ArtistAlbumItem> singles = upstream.singles() == null
                ? List.of()
                : upstream.singles().stream()
                .map(a -> new ArtistDetailResponse.ArtistAlbumItem(
                        a.browseId(), a.title(), a.year(), a.thumbnailUrl(), a.type()
                ))
                .toList();

        List<ArtistDetailResponse.RelatedArtistItem> related = upstream.relatedArtists() == null
                ? List.of()
                : upstream.relatedArtists().stream()
                .map(r -> new ArtistDetailResponse.RelatedArtistItem(
                        r.browseId(), r.name(), r.subscribers(), r.thumbnailUrl()
                ))
                .toList();

        String resolvedBrowseId = upstream.browseId() != null && !upstream.browseId().isBlank()
                ? upstream.browseId().trim()
                : browseId.trim();
        boolean saved = savedArtistRepository.existsByUserIdAndBrowseId(userId, resolvedBrowseId);

        return new ArtistDetailResponse(
                resolvedBrowseId,
                upstream.name(),
                upstream.description(),
                upstream.subscribers(),
                upstream.bannerUrl(),
                upstream.thumbnailUrl(),
                saved,
                topSongs,
                topSongs,
                albums,
                singles,
                related
        );
    }

    @Transactional(readOnly = true)
    public List<SavedArtistResponse> getSavedArtists(UUID userId) {
        return savedArtistRepository.findByUserIdOrderBySavedAtDesc(userId).stream()
                .map(SavedArtistResponse::from)
                .toList();
    }

    @Transactional
    public SavedArtistResponse saveArtist(UUID userId, String browseId) {
        if (browseId == null || browseId.isBlank()) {
            throw new BadRequestException("browseId must not be blank");
        }
        User owner = userRepository.findById(userId)
                .orElseThrow(() -> new ResourceNotFoundException("User not found"));

        String trimmedId = browseId.trim();
        FastApiArtistDetailResponseDto upstream = mediaEngineClient.getArtist(trimmedId);

        String resolvedBrowseId = upstream.browseId() != null && !upstream.browseId().isBlank()
                ? upstream.browseId().trim()
                : trimmedId;
        if (resolvedBrowseId.length() > 128) {
            resolvedBrowseId = resolvedBrowseId.substring(0, 128);
        }
        String name = upstream.name() != null && !upstream.name().isBlank()
                ? upstream.name().trim()
                : "Artysta";
        if (name.length() > 255) {
            name = name.substring(0, 255);
        }
        String subscribers = upstream.subscribers() != null && !upstream.subscribers().isBlank()
                ? upstream.subscribers().trim()
                : null;
        if (subscribers != null && subscribers.length() > 128) {
            subscribers = subscribers.substring(0, 128);
        }
        String thumbnailUrl = upstream.thumbnailUrl() != null && !upstream.thumbnailUrl().isBlank()
                ? upstream.thumbnailUrl().trim()
                : (upstream.bannerUrl() != null && !upstream.bannerUrl().isBlank()
                        ? upstream.bannerUrl().trim()
                        : null);

        final String finalBrowseId = resolvedBrowseId;
        final String finalName = name;
        final String finalSubscribers = subscribers;
        final String finalThumb = thumbnailUrl;

        SavedArtist entity = savedArtistRepository.findByUserIdAndBrowseId(userId, finalBrowseId)
                .map(existing -> {
                    existing.setName(finalName);
                    existing.setSubscribers(finalSubscribers);
                    existing.setThumbnailUrl(finalThumb);
                    return existing;
                })
                .orElseGet(() -> new SavedArtist(
                        owner,
                        finalBrowseId,
                        finalName,
                        finalSubscribers,
                        finalThumb
                ));

        SavedArtist saved = savedArtistRepository.save(entity);
        return SavedArtistResponse.from(saved);
    }

    @Transactional
    public void unsaveArtist(UUID userId, String browseId) {
        if (browseId == null || browseId.isBlank()) {
            throw new BadRequestException("browseId must not be blank");
        }
        savedArtistRepository.deleteByUserIdAndBrowseId(userId, browseId.trim());
    }

    @Transactional
    public AlbumDetailResponse getAlbum(UUID userId, String browseId) {
        if (browseId == null || browseId.isBlank()) {
            throw new BadRequestException("browseId must not be blank");
        }
        String trimmedId = browseId.trim();
        FastApiAlbumDetailResponseDto upstream = mediaEngineClient.getAlbum(trimmedId);

        List<EnrichedTrackItem> tracks = enrichTrackList(
                userId,
                upstream.tracks() != null ? upstream.tracks() : List.of(),
                Collections.emptyMap()
        );

        String resolvedBrowseId = upstream.browseId() != null && !upstream.browseId().isBlank()
                ? upstream.browseId().trim()
                : trimmedId;
        boolean saved = savedAlbumRepository.existsByUserIdAndBrowseId(userId, resolvedBrowseId);

        return new AlbumDetailResponse(
                resolvedBrowseId,
                upstream.title(),
                upstream.artist(),
                upstream.artistBrowseId(),
                upstream.year(),
                upstream.description(),
                upstream.trackCount() > 0 ? upstream.trackCount() : tracks.size(),
                upstream.duration(),
                upstream.coverUrl(),
                saved,
                tracks
        );
    }

    @Transactional(readOnly = true)
    public List<SavedAlbumResponse> getSavedAlbums(UUID userId) {
        return savedAlbumRepository.findByUserIdOrderBySavedAtDesc(userId).stream()
                .map(SavedAlbumResponse::from)
                .toList();
    }

    @Transactional
    public SavedAlbumResponse saveAlbum(UUID userId, String browseId) {
        if (browseId == null || browseId.isBlank()) {
            throw new BadRequestException("browseId must not be blank");
        }
        User owner = userRepository.findById(userId)
                .orElseThrow(() -> new ResourceNotFoundException("User not found"));

        String trimmedId = browseId.trim();
        FastApiAlbumDetailResponseDto upstream = mediaEngineClient.getAlbum(trimmedId);

        List<FastApiSearchTrackDto> incoming = upstream.tracks() != null ? upstream.tracks() : List.of();
        List<Track> persistedTracks = batchResolveAndPersistTracks(incoming);

        String resolvedBrowseId = upstream.browseId() != null && !upstream.browseId().isBlank()
                ? upstream.browseId().trim()
                : trimmedId;
        if (resolvedBrowseId.length() > 128) {
            resolvedBrowseId = resolvedBrowseId.substring(0, 128);
        }
        String artistBrowseId = upstream.artistBrowseId() != null && !upstream.artistBrowseId().isBlank()
                ? upstream.artistBrowseId().trim()
                : null;
        if (artistBrowseId != null && artistBrowseId.length() > 128) {
            artistBrowseId = artistBrowseId.substring(0, 128);
        }
        String releaseYear = upstream.year() != null && !upstream.year().isBlank()
                ? upstream.year().trim()
                : null;
        if (releaseYear != null && releaseYear.length() > 32) {
            releaseYear = releaseYear.substring(0, 32);
        }
        String title = upstream.title() != null && !upstream.title().isBlank()
                ? upstream.title().trim()
                : "Album";
        if (title.length() > 255) {
            title = title.substring(0, 255);
        }
        String artist = upstream.artist() != null && !upstream.artist().isBlank()
                ? upstream.artist().trim()
                : "Unknown Artist";
        if (artist.length() > 255) {
            artist = artist.substring(0, 255);
        }
        String coverUrl = upstream.coverUrl() != null && !upstream.coverUrl().isBlank()
                ? upstream.coverUrl().trim()
                : persistedTracks.stream()
                        .map(Track::getCoverUrl)
                        .filter(u -> u != null && !u.isBlank())
                        .findFirst()
                        .orElse(null);
        int trackCount = upstream.trackCount() > 0 ? upstream.trackCount() : persistedTracks.size();

        final String finalBrowseId = resolvedBrowseId;
        final String finalTitle = title;
        final String finalArtist = artist;
        final String finalArtistBrowseId = artistBrowseId;
        final String finalReleaseYear = releaseYear;
        final String finalCoverUrl = coverUrl;

        SavedAlbum entity = savedAlbumRepository.findByUserIdAndBrowseId(userId, finalBrowseId)
                .map(existing -> {
                    existing.setTitle(finalTitle);
                    existing.setArtist(finalArtist);
                    existing.setArtistBrowseId(finalArtistBrowseId);
                    existing.setReleaseYear(finalReleaseYear);
                    existing.setCoverUrl(finalCoverUrl);
                    existing.setTrackCount(trackCount);
                    return existing;
                })
                .orElseGet(() -> new SavedAlbum(
                        owner,
                        finalBrowseId,
                        finalTitle,
                        finalArtist,
                        finalArtistBrowseId,
                        finalReleaseYear,
                        finalCoverUrl,
                        trackCount
                ));

        SavedAlbum saved = savedAlbumRepository.save(entity);
        return SavedAlbumResponse.from(saved);
    }

    @Transactional
    public void unsaveAlbum(UUID userId, String browseId) {
        if (browseId == null || browseId.isBlank()) {
            throw new BadRequestException("browseId must not be blank");
        }
        savedAlbumRepository.deleteByUserIdAndBrowseId(userId, browseId.trim());
    }

    @Transactional
    public ExploreChartsResponse getExploreCharts(UUID userId, String country) {
        String code = (country == null || country.isBlank()) ? "PL" : country.trim().toUpperCase();
        FastApiExploreChartsResponseDto upstream = mediaEngineClient.getExploreCharts(code);

        List<FastApiExploreChartsResponseDto.ChartTrackDto> rawSongs =
                upstream.songs() != null ? upstream.songs() : List.of();
        List<FastApiExploreChartsResponseDto.ChartTrackDto> rawTrending =
                upstream.trending() != null ? upstream.trending() : List.of();

        Map<String, String[]> songRanks = new HashMap<>();
        List<FastApiSearchTrackDto> songDtos = new ArrayList<>(rawSongs.size());
        for (var s : rawSongs) {
            if (s.externalId() != null) {
                songRanks.put(s.externalId(), new String[]{s.rank(), s.trend()});
                songDtos.add(s.toSearchTrackDto());
            }
        }

        Map<String, String[]> trendingRanks = new HashMap<>();
        List<FastApiSearchTrackDto> trendingDtos = new ArrayList<>(rawTrending.size());
        for (var t : rawTrending) {
            if (t.externalId() != null) {
                trendingRanks.put(t.externalId(), new String[]{t.rank(), t.trend()});
                trendingDtos.add(t.toSearchTrackDto());
            }
        }

        List<EnrichedTrackItem> songs = enrichTrackList(userId, songDtos, songRanks);
        List<EnrichedTrackItem> trending = enrichTrackList(userId, trendingDtos, trendingRanks);

        List<ExploreChartsResponse.ChartArtistItem> artists = upstream.artists() == null
                ? List.of()
                : upstream.artists().stream()
                .map(a -> new ExploreChartsResponse.ChartArtistItem(
                        a.browseId(), a.name(), a.subscribers(), a.rank(), a.trend(), a.thumbnailUrl()
                ))
                .toList();

        return new ExploreChartsResponse(
                upstream.country() != null ? upstream.country() : code,
                songs,
                trending,
                artists
        );
    }

    public MoodCategoriesResponse getExploreMoods() {
        FastApiMoodCategoriesResponseDto upstream = mediaEngineClient.getExploreMoods();
        List<MoodCategoriesResponse.MoodSection> sections = upstream.sections() == null
                ? List.of()
                : upstream.sections().stream()
                .map(sec -> new MoodCategoriesResponse.MoodSection(
                        sec.title(),
                        sec.items() == null
                                ? List.of()
                                : sec.items().stream()
                                .map(item -> new MoodCategoriesResponse.MoodItem(item.title(), item.params()))
                                .toList()
                ))
                .toList();
        return new MoodCategoriesResponse(sections);
    }

    public MoodPlaylistsResponse getExploreMoodPlaylists(String params) {
        if (params == null || params.isBlank()) {
            throw new BadRequestException("params must not be blank");
        }
        FastApiMoodPlaylistsResponseDto upstream = mediaEngineClient.getExploreMoodPlaylists(params.trim());
        List<MoodPlaylistsResponse.MoodPlaylistItem> playlists = upstream.playlists() == null
                ? List.of()
                : upstream.playlists().stream()
                .map(p -> new MoodPlaylistsResponse.MoodPlaylistItem(
                        p.playlistId(), p.title(), p.description(), p.author(), p.thumbnailUrl()
                ))
                .toList();
        return new MoodPlaylistsResponse(
                upstream.params() != null ? upstream.params() : params.trim(),
                playlists
        );
    }

    public PopularPlaylistsResponse getPopularPlaylists(String country) {
        String code = (country == null || country.isBlank()) ? "PL" : country.trim().toUpperCase();
        FastApiPopularPlaylistsResponseDto upstream = mediaEngineClient.getPopularPlaylists(code);
        List<PopularPlaylistsResponse.PopularPlaylistSection> sections = upstream.sections() == null
                ? List.of()
                : upstream.sections().stream()
                .map(sec -> new PopularPlaylistsResponse.PopularPlaylistSection(
                        sec.id(),
                        sec.title(),
                        sec.subtitle(),
                        sec.playlists() == null
                                ? List.of()
                                : sec.playlists().stream()
                                .map(pl -> new PopularPlaylistsResponse.PopularPlaylistItem(
                                        pl.playlistId(),
                                        pl.title(),
                                        pl.description(),
                                        pl.author(),
                                        pl.thumbnailUrl(),
                                        pl.trackCount(),
                                        pl.badge()
                                ))
                                .toList()
                ))
                .toList();
        return new PopularPlaylistsResponse(
                upstream.country() != null ? upstream.country() : code,
                sections
        );
    }

    @Transactional
    public ExplorePlaylistDetailResponse getExplorePlaylist(UUID userId, String playlistId, int limit) {
        if (playlistId == null || playlistId.isBlank()) {
            throw new BadRequestException("playlistId must not be blank");
        }
        int boundedLimit = Math.min(Math.max(1, limit), 100);
        FastApiExplorePlaylistDetailResponseDto upstream =
                mediaEngineClient.getExplorePlaylist(playlistId.trim(), boundedLimit);

        List<EnrichedTrackItem> tracks = enrichTrackList(
                userId,
                upstream.tracks() != null ? upstream.tracks() : List.of(),
                Collections.emptyMap()
        );

        int count = upstream.trackCount() > 0 ? upstream.trackCount() : tracks.size();
        return new ExplorePlaylistDetailResponse(
                upstream.playlistId(),
                upstream.title(),
                upstream.description(),
                upstream.author(),
                upstream.coverUrl(),
                count,
                tracks
        );
    }

    @Transactional
    public PlaylistDetailResponse saveExplorePlaylist(
            UUID userId,
            String playlistId,
            SaveExplorePlaylistRequest request
    ) {
        if (playlistId == null || playlistId.isBlank()) {
            throw new BadRequestException("playlistId must not be blank");
        }
        User owner = userRepository.findById(userId)
                .orElseThrow(() -> new ResourceNotFoundException("User not found"));

        int limit = (request != null && request.limit() != null)
                ? Math.min(Math.max(1, request.limit()), 100)
                : 50;

        FastApiExplorePlaylistDetailResponseDto upstream =
                mediaEngineClient.getExplorePlaylist(playlistId.trim(), limit);

        List<FastApiSearchTrackDto> incoming = upstream.tracks() != null ? upstream.tracks() : List.of();
        List<Track> resolvedTracks = batchResolveAndPersistTracks(incoming);

        String playlistName = (request != null && request.name() != null && !request.name().isBlank())
                ? request.name().trim()
                : (upstream.title() != null && !upstream.title().isBlank()
                        ? upstream.title().trim()
                        : "Zapisana playlista");
        if (playlistName.length() > 200) {
            playlistName = playlistName.substring(0, 200);
        }

        String playlistDesc = (request != null && request.description() != null && !request.description().isBlank())
                ? request.description().trim()
                : (upstream.description() != null && !upstream.description().isBlank()
                        ? upstream.description().trim()
                        : (upstream.author() != null && !upstream.author().isBlank()
                                ? "Zapisano z Odkrywaj · " + upstream.author().trim()
                                : "Zapisano z Odkrywaj"));

        String coverUrl = (upstream.coverUrl() != null && !upstream.coverUrl().isBlank())
                ? upstream.coverUrl().trim()
                : resolvedTracks.stream()
                        .map(Track::getCoverUrl)
                        .filter(url -> url != null && !url.isBlank())
                        .findFirst()
                        .orElse(null);

        boolean isPublic = request != null && Boolean.TRUE.equals(request.isPublic());

        Playlist playlist = playlistRepository.save(new Playlist(
                owner,
                playlistName,
                playlistDesc,
                coverUrl,
                isPublic
        ));

        List<PlaylistTrack> playlistTracks = new ArrayList<>(resolvedTracks.size());
        for (int i = 0; i < resolvedTracks.size(); i++) {
            playlistTracks.add(new PlaylistTrack(playlist, resolvedTracks.get(i), i));
        }
        List<PlaylistTrack> savedItems = playlistTracks.isEmpty()
                ? List.of()
                : playlistTrackRepository.saveAll(playlistTracks);

        List<UUID> trackIds = resolvedTracks.stream().map(Track::getId).toList();
        Set<UUID> likedIds = trackIds.isEmpty()
                ? Collections.emptySet()
                : likedTrackRepository.findLikedTrackIds(userId, trackIds);

        List<PlaylistTrackItemResponse> itemResponses = savedItems.stream()
                .map(pt -> new PlaylistTrackItemResponse(
                        pt.getPosition(),
                        pt.getAddedAt(),
                        TrackResponse.from(pt.getTrack(), likedIds.contains(pt.getTrack().getId()))
                ))
                .toList();

        return PlaylistDetailResponse.from(playlist, itemResponses);
    }

    /**
     * Batch-resolves or persists YouTube tracks in two queries max (1 SELECT IN + 1 batch INSERT)
     * preserving incoming deduplicated order.
     */
    private List<Track> batchResolveAndPersistTracks(List<FastApiSearchTrackDto> incoming) {
        if (incoming == null || incoming.isEmpty()) {
            return List.of();
        }
        Map<String, FastApiSearchTrackDto> deduped = new LinkedHashMap<>();
        for (FastApiSearchTrackDto dto : incoming) {
            if (dto == null || dto.externalId() == null || dto.externalId().isBlank()) {
                continue;
            }
            deduped.putIfAbsent(dto.externalId().trim(), dto);
        }
        if (deduped.isEmpty()) {
            return List.of();
        }

        List<String> externalIds = new ArrayList<>(deduped.keySet());
        List<Track> existingList =
                trackRepository.findBySourceProviderAndExternalIdIn(SourceProvider.YOUTUBE, externalIds);
        Map<String, Track> tracksByExternalId = new HashMap<>();
        for (Track track : existingList) {
            tracksByExternalId.put(track.getExternalId(), track);
        }

        List<Track> toCreate = new ArrayList<>();
        for (Map.Entry<String, FastApiSearchTrackDto> entry : deduped.entrySet()) {
            String extId = entry.getKey();
            FastApiSearchTrackDto dto = entry.getValue();
            if (!tracksByExternalId.containsKey(extId)) {
                toCreate.add(new Track(
                        dto.sourceProvider() != null ? dto.sourceProvider() : SourceProvider.YOUTUBE,
                        extId,
                        dto.title() != null && !dto.title().isBlank() ? dto.title().trim() : "Untitled",
                        dto.artist() != null && !dto.artist().isBlank() ? dto.artist().trim() : "Unknown Artist",
                        dto.album() != null && !dto.album().isBlank() ? dto.album().trim() : null,
                        dto.durationMs() != null ? dto.durationMs() : 0,
                        dto.coverUrl() != null && !dto.coverUrl().isBlank() ? dto.coverUrl().trim() : null,
                        dto.sourceUrl() != null && !dto.sourceUrl().isBlank()
                                ? dto.sourceUrl().trim()
                                : "https://www.youtube.com/watch?v=" + extId
                ));
            }
        }

        if (!toCreate.isEmpty()) {
            List<Track> saved = trackRepository.saveAllAndFlush(toCreate);
            for (Track track : saved) {
                tracksByExternalId.put(track.getExternalId(), track);
            }
        }

        List<Track> ordered = new ArrayList<>(deduped.size());
        for (String extId : deduped.keySet()) {
            Track t = tracksByExternalId.get(extId);
            if (t != null) {
                ordered.add(t);
            }
        }
        return ordered;
    }

    /**
     * Batch-resolves or persists YouTube tracks from FastAPI into `tracks` so every returned item
     * carries a real local `sonusId` (UUID) and the logged-in user's `isLiked` flag without N+1 queries.
     */
    private List<EnrichedTrackItem> enrichTrackList(
            UUID userId,
            List<FastApiSearchTrackDto> incoming,
            Map<String, String[]> rankTrendByExternalId
    ) {
        if (incoming == null || incoming.isEmpty()) {
            return List.of();
        }

        // Deduplicate by externalId while preserving order
        Map<String, FastApiSearchTrackDto> deduped = new LinkedHashMap<>();
        for (FastApiSearchTrackDto dto : incoming) {
            if (dto == null || dto.externalId() == null || dto.externalId().isBlank()) {
                continue;
            }
            deduped.putIfAbsent(dto.externalId().trim(), dto);
        }
        if (deduped.isEmpty()) {
            return List.of();
        }

        List<String> externalIds = new ArrayList<>(deduped.keySet());
        List<Track> existingList =
                trackRepository.findBySourceProviderAndExternalIdIn(SourceProvider.YOUTUBE, externalIds);
        Map<String, Track> tracksByExternalId = new HashMap<>();
        for (Track track : existingList) {
            tracksByExternalId.put(track.getExternalId(), track);
        }

        List<Track> toCreate = new ArrayList<>();
        for (Map.Entry<String, FastApiSearchTrackDto> entry : deduped.entrySet()) {
            String extId = entry.getKey();
            FastApiSearchTrackDto dto = entry.getValue();
            if (!tracksByExternalId.containsKey(extId)) {
                Track created = new Track(
                        dto.sourceProvider() != null ? dto.sourceProvider() : SourceProvider.YOUTUBE,
                        extId,
                        dto.title() != null && !dto.title().isBlank() ? dto.title().trim() : "Untitled",
                        dto.artist() != null && !dto.artist().isBlank() ? dto.artist().trim() : "Unknown Artist",
                        dto.album() != null && !dto.album().isBlank() ? dto.album().trim() : null,
                        dto.durationMs() != null ? dto.durationMs() : 0,
                        dto.coverUrl() != null && !dto.coverUrl().isBlank() ? dto.coverUrl().trim() : null,
                        dto.sourceUrl() != null && !dto.sourceUrl().isBlank()
                                ? dto.sourceUrl().trim()
                                : "https://www.youtube.com/watch?v=" + extId
                );
                toCreate.add(created);
            }
        }

        if (!toCreate.isEmpty()) {
            List<Track> saved = trackRepository.saveAllAndFlush(toCreate);
            for (Track track : saved) {
                tracksByExternalId.put(track.getExternalId(), track);
            }
        }

        List<UUID> allTrackIds = tracksByExternalId.values().stream()
                .map(Track::getId)
                .toList();
        Set<UUID> likedIds = allTrackIds.isEmpty()
                ? Collections.emptySet()
                : likedTrackRepository.findLikedTrackIds(userId, allTrackIds);

        List<EnrichedTrackItem> results = new ArrayList<>(deduped.size());
        for (Map.Entry<String, FastApiSearchTrackDto> entry : deduped.entrySet()) {
            String extId = entry.getKey();
            FastApiSearchTrackDto dto = entry.getValue();
            Track track = tracksByExternalId.get(extId);
            if (track == null) {
                continue;
            }
            boolean isLiked = likedIds.contains(track.getId());
            String[] rankTrend = rankTrendByExternalId.get(extId);
            results.add(new EnrichedTrackItem(
                    TrackResponse.from(track, isLiked, dto.artistBrowseId(), dto.albumBrowseId()),
                    track.getId(),
                    isLiked,
                    dto.artistBrowseId(),
                    dto.albumBrowseId(),
                    rankTrend != null ? rankTrend[0] : null,
                    rankTrend != null ? rankTrend[1] : null
            ));
        }
        return results;
    }
}
