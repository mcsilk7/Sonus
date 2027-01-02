package com.sonus.core.service.playlistimport;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedPlaylistFile;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedTrackEntry;
import com.sonus.core.exception.BadRequestException;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Component;

/**
 * Pure JSON playlist parser supporting:
 * - Array root: {@code [{ title, artist, album?, durationMs? }]}
 * - Object root: {@code { name?, tracks: [...] }} (also accepts {@code items} and nested {@code track})
 */
@Component
public class JsonPlaylistParser {

    private final ObjectMapper objectMapper;

    public JsonPlaylistParser(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public ParsedPlaylistFile parse(String content) {
        if (content == null || content.isBlank()) {
            return new ParsedPlaylistFile(null, List.of());
        }

        JsonNode root;
        try {
            root = objectMapper.readTree(content);
        } catch (JsonProcessingException ex) {
            throw new BadRequestException("Invalid JSON playlist file: " + ex.getOriginalMessage());
        }

        if (root == null || root.isNull()) {
            return new ParsedPlaylistFile(null, List.of());
        }

        String suggestedName = null;
        JsonNode trackArray;

        if (root.isArray()) {
            trackArray = root;
        } else if (root.isObject()) {
            suggestedName = firstText(root, "name", "playlistName", "playlist_name", "title");
            trackArray = root.get("tracks");
            if (trackArray == null || trackArray.isNull()) {
                trackArray = root.get("items");
            }
            if (trackArray == null || !trackArray.isArray()) {
                throw new BadRequestException("JSON playlist object must contain a 'tracks' array");
            }
        } else {
            throw new BadRequestException("JSON playlist must be an array of tracks or an object with a 'tracks' array");
        }

        List<ParsedTrackEntry> tracks = new ArrayList<>();
        for (JsonNode element : trackArray) {
            if (element == null || !element.isObject()) {
                continue;
            }
            JsonNode node = element.has("track") && element.get("track").isObject()
                    ? element.get("track")
                    : element;

            String title = firstText(node, "title", "trackName", "track_name", "name");
            if (title == null || title.isBlank()) {
                continue;
            }

            String artist = extractArtist(node);
            String album = extractAlbum(node);
            Integer durationMs = extractDurationMs(node);

            tracks.add(new ParsedTrackEntry(
                    tracks.size(),
                    PlaylistParserUtils.truncate(title.trim(), 512),
                    PlaylistParserUtils.truncate(artist, 512),
                    PlaylistParserUtils.truncate(album, 512),
                    durationMs
            ));
        }

        return new ParsedPlaylistFile(PlaylistParserUtils.truncate(suggestedName, 255), tracks);
    }

    private String extractArtist(JsonNode node) {
        JsonNode direct = firstPresent(node, "artist", "artistName", "artist_name");
        if (direct != null && direct.isTextual()) {
            return PlaylistParserUtils.normalizeArtistList(direct.asText());
        }

        JsonNode artists = node.get("artists");
        if (artists != null) {
            if (artists.isTextual()) {
                return PlaylistParserUtils.normalizeArtistList(artists.asText());
            }
            if (artists.isArray()) {
                List<String> parts = new ArrayList<>();
                for (JsonNode item : artists) {
                    if (item == null || item.isNull()) {
                        continue;
                    }
                    if (item.isTextual() && !item.asText().isBlank()) {
                        parts.add(item.asText().trim());
                    } else if (item.isObject()) {
                        String n = firstText(item, "name", "artist");
                        if (n != null && !n.isBlank()) {
                            parts.add(n.trim());
                        }
                    }
                }
                if (!parts.isEmpty()) {
                    return PlaylistParserUtils.normalizeArtistList(String.join(", ", parts));
                }
            }
        }
        return "";
    }

    private String extractAlbum(JsonNode node) {
        JsonNode album = firstPresent(node, "album", "albumName", "album_name");
        if (album == null || album.isNull()) {
            return null;
        }
        if (album.isTextual()) {
            return PlaylistParserUtils.blankToNull(album.asText());
        }
        if (album.isObject()) {
            return PlaylistParserUtils.blankToNull(firstText(album, "name", "title"));
        }
        return null;
    }

    private Integer extractDurationMs(JsonNode node) {
        JsonNode msNode = firstPresent(node, "durationMs", "duration_ms");
        if (msNode != null && !msNode.isNull()) {
            if (msNode.isNumber()) {
                long val = Math.round(msNode.asDouble());
                return val > 0 ? (int) Math.min(val, Integer.MAX_VALUE) : null;
            }
            if (msNode.isTextual()) {
                return PlaylistParserUtils.parseDurationMs(msNode.asText(), PlaylistParserUtils.DurationUnit.MILLISECONDS);
            }
        }
        JsonNode generic = firstPresent(node, "duration", "durationSeconds", "duration_seconds");
        if (generic != null && !generic.isNull()) {
            boolean explicitSec = node.has("durationSeconds") || node.has("duration_seconds");
            if (generic.isNumber()) {
                double val = generic.asDouble();
                if (val <= 0) {
                    return null;
                }
                if (explicitSec || val < 10_000) {
                    return (int) Math.round(val * 1000.0);
                }
                return (int) Math.min(Math.round(val), Integer.MAX_VALUE);
            }
            if (generic.isTextual()) {
                return PlaylistParserUtils.parseDurationMs(
                        generic.asText(),
                        explicitSec
                                ? PlaylistParserUtils.DurationUnit.SECONDS
                                : PlaylistParserUtils.DurationUnit.AUTO
                );
            }
        }
        return null;
    }

    private static JsonNode firstPresent(JsonNode node, String... keys) {
        for (String key : keys) {
            JsonNode candidate = node.get(key);
            if (candidate != null && !candidate.isNull()) {
                return candidate;
            }
        }
        return null;
    }

    private static String firstText(JsonNode node, String... keys) {
        for (String key : keys) {
            JsonNode candidate = node.get(key);
            if (candidate != null && candidate.isTextual() && !candidate.asText().isBlank()) {
                return candidate.asText().trim();
            }
        }
        return null;
    }
}
