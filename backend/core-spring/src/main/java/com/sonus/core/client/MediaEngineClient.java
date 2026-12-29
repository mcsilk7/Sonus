package com.sonus.core.client;

import com.sonus.core.client.dto.FastApiAlbumDetailResponseDto;
import com.sonus.core.client.dto.FastApiArtistDetailResponseDto;
import com.sonus.core.client.dto.FastApiAutoplayRecommendationsResponseDto;
import com.sonus.core.client.dto.FastApiAutoplayRequestDto;
import com.sonus.core.client.dto.FastApiExploreChartsResponseDto;
import com.sonus.core.client.dto.FastApiExplorePlaylistDetailResponseDto;
import com.sonus.core.client.dto.FastApiHomeRecommendationsResponseDto;
import com.sonus.core.client.dto.FastApiLyricsResponseDto;
import com.sonus.core.client.dto.FastApiMoodCategoriesResponseDto;
import com.sonus.core.client.dto.FastApiMoodPlaylistsResponseDto;
import com.sonus.core.client.dto.FastApiPopularPlaylistsResponseDto;
import com.sonus.core.client.dto.FastApiPresignResponseDto;
import com.sonus.core.client.dto.FastApiSearchResponseDto;
import com.sonus.core.client.dto.FastApiSearchSuggestionsResponseDto;
import com.sonus.core.config.MediaClientConfig;
import com.sonus.core.config.SonusProperties;
import com.sonus.core.domain.enums.SourceProvider;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.exception.UpstreamServiceException;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

@Component
public class MediaEngineClient {

    private final RestClient restClient;
    private final HttpClient streamingHttpClient;
    private final String mediaServiceBaseUrl;
    private final String internalApiKey;

    public MediaEngineClient(
            RestClient mediaEngineRestClient,
            HttpClient mediaStreamingHttpClient,
            SonusProperties properties
    ) {
        this.restClient = mediaEngineRestClient;
        this.streamingHttpClient = mediaStreamingHttpClient;
        String base = properties.mediaService().url();
        this.mediaServiceBaseUrl = base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
        this.internalApiKey = properties.mediaService().internalApiKey();
    }

    public FastApiSearchResponseDto search(String query, List<SourceProvider> providers, int limit) {
        try {
            FastApiSearchResponseDto response = restClient.get()
                    .uri(uriBuilder -> {
                        var builder = uriBuilder
                                .path("/internal/v1/search")
                                .queryParam("q", query)
                                .queryParam("limit", limit);
                        for (SourceProvider provider : providers) {
                            builder.queryParam("providers", provider.name());
                        }
                        return builder.build();
                    })
                    .retrieve()
                    .body(FastApiSearchResponseDto.class);

            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty search response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            throw new UpstreamServiceException(
                    "Media engine search failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine search service is unreachable", ex);
        }
    }

    public FastApiPresignResponseDto getPresignedUrl(UUID trackId) {
        try {
            FastApiPresignResponseDto response = restClient.get()
                    .uri("/internal/v1/media/{trackId}/presign", trackId)
                    .retrieve()
                    .body(FastApiPresignResponseDto.class);

            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty presign response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == HttpStatus.NOT_FOUND.value()) {
                throw new ResourceNotFoundException("Track not found in media engine: " + trackId);
            }
            throw new UpstreamServiceException(
                    "Failed to generate presigned audio URL (HTTP " + ex.getStatusCode().value() + ")",
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine presign service is unreachable", ex);
        }
    }

    public HttpResponse<InputStream> openStream(UUID trackId, String rangeHeader) {
        return openStream(trackId, rangeHeader, null);
    }

    public HttpResponse<InputStream> openStream(UUID trackId, String rangeHeader, String compat) {
        String query = (compat != null && !compat.isBlank()) ? "?compat=" + compat.trim().toLowerCase() : "";
        URI uri = URI.create(mediaServiceBaseUrl + "/internal/v1/media/" + trackId + "/stream" + query);
        HttpRequest.Builder reqBuilder = HttpRequest.newBuilder(uri)
                .GET()
                .timeout(Duration.ofSeconds(90))
                .header(MediaClientConfig.INTERNAL_API_KEY_HEADER, internalApiKey);

        if (rangeHeader != null && !rangeHeader.isBlank()) {
            reqBuilder.header(HttpHeaders.RANGE, rangeHeader);
        }

        try {
            HttpResponse<InputStream> response = streamingHttpClient.send(
                    reqBuilder.build(),
                    HttpResponse.BodyHandlers.ofInputStream()
            );

            int status = response.statusCode();
            if (status >= 400) {
                try (InputStream body = response.body()) {
                    body.readAllBytes();
                } catch (IOException ignored) {
                    // Best-effort drain/close on upstream error
                }
                if (status == HttpStatus.NOT_FOUND.value()) {
                    throw new ResourceNotFoundException("Track not found: " + trackId);
                }
                throw new UpstreamServiceException("Media engine stream failed with HTTP " + status);
            }
            return response;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new UpstreamServiceException("Interrupted while streaming audio from media engine", ex);
        } catch (IOException ex) {
            throw new UpstreamServiceException("Failed to open audio stream from media engine", ex);
        }
    }

    public FastApiHomeRecommendationsResponseDto getHomeRecommendations(UUID userId, int limit) {
        try {
            FastApiHomeRecommendationsResponseDto response = restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/internal/recommendations/home")
                            .queryParam("user_id", userId)
                            .queryParam("limit", limit)
                            .build())
                    .retrieve()
                    .body(FastApiHomeRecommendationsResponseDto.class);

            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty home recommendations response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            throw new UpstreamServiceException(
                    "Media engine home recommendations failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine recommendation service is unreachable", ex);
        }
    }

    public FastApiAutoplayRecommendationsResponseDto getAutoplayRecommendations(
            FastApiAutoplayRequestDto request
    ) {
        try {
            FastApiAutoplayRecommendationsResponseDto response = restClient.post()
                    .uri("/internal/recommendations/autoplay")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(request)
                    .retrieve()
                    .body(FastApiAutoplayRecommendationsResponseDto.class);

            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty autoplay response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            throw new UpstreamServiceException(
                    "Media engine autoplay failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine autoplay service is unreachable", ex);
        }
    }

    // -------------------------------------------------------------------------
    // Rich Metadata & Explore (v1.4)
    // -------------------------------------------------------------------------

    public FastApiLyricsResponseDto getLyrics(String externalId) {
        try {
            FastApiLyricsResponseDto response = restClient.get()
                    .uri("/internal/tracks/{externalId}/lyrics", externalId)
                    .retrieve()
                    .body(FastApiLyricsResponseDto.class);
            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty lyrics response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            throw new UpstreamServiceException(
                    "Media engine lyrics failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine lyrics service is unreachable", ex);
        }
    }

    public FastApiLyricsResponseDto searchLyricsByMetadata(String artist, String title) {
        try {
            FastApiLyricsResponseDto response = restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/internal/tracks/lyrics/search")
                            .queryParam("artist", artist != null ? artist : "")
                            .queryParam("title", title)
                            .build())
                    .retrieve()
                    .body(FastApiLyricsResponseDto.class);
            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty lyrics search response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            throw new UpstreamServiceException(
                    "Media engine lyrics search failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine lyrics service is unreachable", ex);
        }
    }

    public FastApiSearchSuggestionsResponseDto getSearchSuggestions(String query) {
        try {
            FastApiSearchSuggestionsResponseDto response = restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/internal/search/suggestions")
                            .queryParam("q", query)
                            .build())
                    .retrieve()
                    .body(FastApiSearchSuggestionsResponseDto.class);
            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty suggestions response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            throw new UpstreamServiceException(
                    "Media engine suggestions failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine suggestions service is unreachable", ex);
        }
    }

    public FastApiArtistDetailResponseDto getArtist(String browseId) {
        try {
            FastApiArtistDetailResponseDto response = restClient.get()
                    .uri("/internal/artists/{browseId}", browseId)
                    .retrieve()
                    .body(FastApiArtistDetailResponseDto.class);
            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty artist response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == HttpStatus.NOT_FOUND.value()) {
                throw new ResourceNotFoundException("Artist not found: " + browseId);
            }
            throw new UpstreamServiceException(
                    "Media engine artist lookup failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine artist service is unreachable", ex);
        }
    }

    public FastApiAlbumDetailResponseDto getAlbum(String browseId) {
        try {
            FastApiAlbumDetailResponseDto response = restClient.get()
                    .uri("/internal/albums/{browseId}", browseId)
                    .retrieve()
                    .body(FastApiAlbumDetailResponseDto.class);
            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty album response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == HttpStatus.NOT_FOUND.value()) {
                throw new ResourceNotFoundException("Album not found: " + browseId);
            }
            throw new UpstreamServiceException(
                    "Media engine album lookup failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine album service is unreachable", ex);
        }
    }

    public FastApiExploreChartsResponseDto getExploreCharts(String country) {
        try {
            FastApiExploreChartsResponseDto response = restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/internal/explore/charts")
                            .queryParam("country", country)
                            .build())
                    .retrieve()
                    .body(FastApiExploreChartsResponseDto.class);
            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty charts response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            throw new UpstreamServiceException(
                    "Media engine charts lookup failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine charts service is unreachable", ex);
        }
    }

    public FastApiMoodCategoriesResponseDto getExploreMoods() {
        try {
            FastApiMoodCategoriesResponseDto response = restClient.get()
                    .uri("/internal/explore/moods")
                    .retrieve()
                    .body(FastApiMoodCategoriesResponseDto.class);
            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty moods response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            throw new UpstreamServiceException(
                    "Media engine moods lookup failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine moods service is unreachable", ex);
        }
    }

    public FastApiMoodPlaylistsResponseDto getExploreMoodPlaylists(String params) {
        try {
            FastApiMoodPlaylistsResponseDto response = restClient.get()
                    .uri("/internal/explore/moods/{params}", params)
                    .retrieve()
                    .body(FastApiMoodPlaylistsResponseDto.class);
            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty mood playlists response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            throw new UpstreamServiceException(
                    "Media engine mood playlists failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine mood playlists service is unreachable", ex);
        }
    }

    public FastApiPopularPlaylistsResponseDto getPopularPlaylists(String country) {
        try {
            FastApiPopularPlaylistsResponseDto response = restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/internal/explore/popular-playlists")
                            .queryParam("country", country)
                            .build())
                    .retrieve()
                    .body(FastApiPopularPlaylistsResponseDto.class);
            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty popular playlists response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            throw new UpstreamServiceException(
                    "Media engine popular playlists failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine popular playlists service is unreachable", ex);
        }
    }

    public FastApiExplorePlaylistDetailResponseDto getExplorePlaylist(String playlistId, int limit) {
        try {
            FastApiExplorePlaylistDetailResponseDto response = restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path("/internal/explore/playlists/{playlistId}")
                            .queryParam("limit", limit)
                            .build(playlistId))
                    .retrieve()
                    .body(FastApiExplorePlaylistDetailResponseDto.class);
            if (response == null) {
                throw new UpstreamServiceException("Media engine returned an empty explore playlist response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == HttpStatus.NOT_FOUND.value()) {
                throw new ResourceNotFoundException("Explore playlist not found: " + playlistId);
            }
            throw new UpstreamServiceException(
                    "Media engine explore playlist failed with HTTP " + ex.getStatusCode().value(),
                    ex
            );
        } catch (RestClientException ex) {
            throw new UpstreamServiceException("Media engine explore playlist service is unreachable", ex);
        }
    }
}
