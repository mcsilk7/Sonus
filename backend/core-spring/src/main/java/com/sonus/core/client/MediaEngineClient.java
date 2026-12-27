package com.sonus.core.client;

import com.sonus.core.client.dto.FastApiAutoplayRecommendationsResponseDto;
import com.sonus.core.client.dto.FastApiAutoplayRequestDto;
import com.sonus.core.client.dto.FastApiHomeRecommendationsResponseDto;
import com.sonus.core.client.dto.FastApiPresignResponseDto;
import com.sonus.core.client.dto.FastApiSearchResponseDto;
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
        URI uri = URI.create(mediaServiceBaseUrl + "/internal/v1/media/" + trackId + "/stream");
        HttpRequest.Builder reqBuilder = HttpRequest.newBuilder(uri)
                .GET()
                .timeout(Duration.ofSeconds(60))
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
}
