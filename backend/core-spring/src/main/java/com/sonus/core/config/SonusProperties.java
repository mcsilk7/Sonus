package com.sonus.core.config;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "sonus")
public record SonusProperties(
        Jwt jwt,
        MediaService mediaService,
        Redis redis,
        Cors cors,
        PlaylistImport playlistImport
) {
    public static final String DEFAULT_PLAYLIST_IMPORTS_STREAM = "sonus:playlist-imports";
    public static final long DEFAULT_IMPORT_MAX_FILE_SIZE_BYTES = 5L * 1024 * 1024;
    public static final int DEFAULT_IMPORT_MAX_TRACKS = 500;
    public static final int DEFAULT_IMPORT_JOB_TTL_HOURS = 24;

    public PlaylistImport effectivePlaylistImport() {
        return playlistImport != null ? playlistImport : PlaylistImport.defaults();
    }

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
            String eventsStream,
            String playlistImportsStream
    ) {
        public String effectivePlaylistImportsStream() {
            return (playlistImportsStream != null && !playlistImportsStream.isBlank())
                    ? playlistImportsStream
                    : DEFAULT_PLAYLIST_IMPORTS_STREAM;
        }
    }

    public record Cors(
            List<String> allowedOrigins
    ) {}

    public record PlaylistImport(
            long maxFileSizeBytes,
            int maxTracks,
            int jobTtlHours
    ) {
        public static PlaylistImport defaults() {
            return new PlaylistImport(
                    DEFAULT_IMPORT_MAX_FILE_SIZE_BYTES,
                    DEFAULT_IMPORT_MAX_TRACKS,
                    DEFAULT_IMPORT_JOB_TTL_HOURS
            );
        }

        public long effectiveMaxFileSizeBytes() {
            return maxFileSizeBytes > 0 ? maxFileSizeBytes : DEFAULT_IMPORT_MAX_FILE_SIZE_BYTES;
        }

        public int effectiveMaxTracks() {
            return maxTracks > 0 ? maxTracks : DEFAULT_IMPORT_MAX_TRACKS;
        }

        public int effectiveJobTtlHours() {
            return jobTtlHours > 0 ? jobTtlHours : DEFAULT_IMPORT_JOB_TTL_HOURS;
        }
    }
}
