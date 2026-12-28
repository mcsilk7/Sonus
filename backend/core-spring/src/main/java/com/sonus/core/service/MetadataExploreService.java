package com.sonus.core.service;

import com.sonus.core.client.MediaEngineClient;
import com.sonus.core.client.dto.FastApiAlbumDetailResponseDto;
import com.sonus.core.client.dto.FastApiArtistDetailResponseDto;
import com.sonus.core.client.dto.FastApiExploreChartsResponseDto;
import com.sonus.core.client.dto.FastApiExplorePlaylistDetailResponseDto;
import com.sonus.core.client.dto.FastApiLyricsResponseDto;
import com.sonus.core.client.dto.FastApiMoodCategoriesResponseDto;
import com.sonus.core.client.dto.FastApiMoodPlaylistsResponseDto;
import com.sonus.core.client.dto.FastApiSearchSuggestionsResponseDto;
import com.sonus.core.client.dto.FastApiSearchTrackDto;
import com.sonus.core.domain.entity.Track;
import com.sonus.core.domain.enums.SourceProvider;
import com.sonus.core.dto.explore.AlbumDetailResponse;
import com.sonus.core.dto.explore.ArtistDetailResponse;
import com.sonus.core.dto.explore.EnrichedTrackItem;
import com.sonus.core.dto.explore.ExploreChartsResponse;
import com.sonus.core.dto.explore.ExplorePlaylistDetailResponse;
import com.sonus.core.dto.explore.LyricsResponse;
import com.sonus.core.dto.explore.MoodCategoriesResponse;
import com.sonus.core.dto.explore.MoodPlaylistsResponse;
import com.sonus.core.dto.explore.SearchSuggestionsResponse;
import com.sonus.core.dto.track.TrackResponse;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.repository.LikedTrackRepository;
import com.sonus.core.repository.TrackRepository;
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

    public MetadataExploreService(
            MediaEngineClient mediaEngineClient,
            TrackRepository trackRepository,
            LikedTrackRepository likedTrackRepository
    ) {
        this.mediaEngineClient = mediaEngineClient;
        this.trackRepository = trackRepository;
        this.likedTrackRepository = likedTrackRepository;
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

        List<EnrichedTrackItem> topSongs = enrichTrackList(
                userId,
                upstream.topSongs() != null ? upstream.topSongs() : List.of(),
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

        return new ArtistDetailResponse(
                upstream.browseId(),
                upstream.name(),
                upstream.description(),
                upstream.subscribers(),
                upstream.bannerUrl(),
                upstream.thumbnailUrl(),
                topSongs,
                albums,
                singles,
                related
        );
    }

    @Transactional
    public AlbumDetailResponse getAlbum(UUID userId, String browseId) {
        if (browseId == null || browseId.isBlank()) {
            throw new BadRequestException("browseId must not be blank");
        }
        FastApiAlbumDetailResponseDto upstream = mediaEngineClient.getAlbum(browseId.trim());

        List<EnrichedTrackItem> tracks = enrichTrackList(
                userId,
                upstream.tracks() != null ? upstream.tracks() : List.of(),
                Collections.emptyMap()
        );

        return new AlbumDetailResponse(
                upstream.browseId(),
                upstream.title(),
                upstream.artist(),
                upstream.artistBrowseId(),
                upstream.year(),
                upstream.description(),
                upstream.trackCount() > 0 ? upstream.trackCount() : tracks.size(),
                upstream.duration(),
                upstream.coverUrl(),
                tracks
        );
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

        return new ExplorePlaylistDetailResponse(
                upstream.playlistId(),
                upstream.title(),
                upstream.description(),
                upstream.author(),
                upstream.coverUrl(),
                tracks
        );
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
                    TrackResponse.from(track, isLiked),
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
