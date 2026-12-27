package com.sonus.core.config;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "sonus")
public record SonusProperties(
        Jwt jwt,
        MediaService mediaService,
        Redis redis,
        Cors cors
) {
    public record Jwt(
            String secret,
            long accessExpirationMs,
            long refreshExpirationMs
    ) {}

    public record MediaService(
            String url,
            String internalApiKey
    ) {}

    public record Redis(
            String eventsStream
    ) {}

    public record Cors(
            List<String> allowedOrigins
    ) {}
}
