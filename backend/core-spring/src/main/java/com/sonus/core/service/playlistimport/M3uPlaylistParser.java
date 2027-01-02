package com.sonus.core.service.playlistimport;

import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedPlaylistFile;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedTrackEntry;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/**
 * Pure M3U / M3U8 playlist parser supporting:
 * - {@code #EXTINF:<seconds>,<Artist> - <Title>} (including attributes before comma)
 * - {@code #PLAYLIST:<name>} header
 * - fallback to cleaned filename when {@code #EXTINF} is missing
 * - ignoring {@code #EXTM3U} and other comment directives
 */
@Component
public class M3uPlaylistParser {

    private static final Pattern LEADING_DURATION_PATTERN = Pattern.compile("^(-?\\d+(?:\\.\\d+)?)");
    private static final Pattern TRACK_NUMBER_PREFIX = Pattern.compile("^(?:\\d{1,3}\\s*[.)_]\\s*|0\\d{1,2}\\s*-\\s+)");
    private static final Pattern AUDIO_EXTENSION = Pattern.compile(
            "\\.(?:mp3|flac|m4a|aac|ogg|opus|wav|wma|webm|alac|aiff|aif|mp4)$",
            Pattern.CASE_INSENSITIVE
    );

    public ParsedPlaylistFile parse(String content) {
        if (content == null || content.isBlank()) {
            return new ParsedPlaylistFile(null, List.of());
        }

        String[] lines = content.split("\\r?\\n");
        String suggestedName = null;
        List<ParsedTrackEntry> tracks = new ArrayList<>();
        PendingExtInf pending = null;

        for (String rawLine : lines) {
            String line = rawLine != null ? rawLine.trim() : "";
            if (line.isEmpty()) {
                continue;
            }

            if (line.startsWith("#")) {
                String upper = line.toUpperCase(Locale.ROOT);
                if (upper.startsWith("#EXTINF:")) {
                    if (pending != null && !pending.title.isEmpty()) {
                        addTrack(tracks, pending.title, pending.artist, pending.durationMs);
                    }
                    pending = parseExtInf(line.substring("#EXTINF:".length()));
                } else if (upper.startsWith("#PLAYLIST:")) {
                    String name = line.substring("#PLAYLIST:".length()).trim();
                    if (!name.isEmpty()) {
                        suggestedName = name;
                    }
                }
                // Ignore #EXTM3U and all other comments/directives
                continue;
            }

            // Resource line (path or URL)
            if (pending != null) {
                if (!pending.title.isEmpty()) {
                    addTrack(tracks, pending.title, pending.artist, pending.durationMs);
                } else {
                    ArtistTitle fromFile = parseFromPath(line);
                    if (fromFile != null && !fromFile.title.isEmpty()) {
                        addTrack(tracks, fromFile.title, fromFile.artist, pending.durationMs);
                    }
                }
                pending = null;
            } else {
                ArtistTitle fromFile = parseFromPath(line);
                if (fromFile != null && !fromFile.title.isEmpty()) {
                    addTrack(tracks, fromFile.title, fromFile.artist, null);
                }
            }
        }

        // Handle trailing #EXTINF without a following path line
        if (pending != null && !pending.title.isEmpty()) {
            addTrack(tracks, pending.title, pending.artist, pending.durationMs);
        }

        return new ParsedPlaylistFile(PlaylistParserUtils.truncate(suggestedName, 255), tracks);
    }

    private PendingExtInf parseExtInf(String body) {
        int commaIdx = body.indexOf(',');
        String metaPart = commaIdx >= 0 ? body.substring(0, commaIdx).trim() : body.trim();
        String displayPart = commaIdx >= 0 ? body.substring(commaIdx + 1).trim() : "";

        Integer durationMs = null;
        Matcher matcher = LEADING_DURATION_PATTERN.matcher(metaPart);
        if (matcher.find()) {
            try {
                double seconds = Double.parseDouble(matcher.group(1));
                if (seconds > 0) {
                    durationMs = (int) Math.round(seconds * 1000.0);
                }
            } catch (NumberFormatException ignored) {
                durationMs = null;
            }
        }

        ArtistTitle split = splitArtistAndTitle(displayPart);
        return new PendingExtInf(split.artist, split.title, durationMs);
    }

    private ArtistTitle parseFromPath(String pathOrUrl) {
        String cleaned = pathOrUrl.trim();
        if (cleaned.isEmpty()) {
            return null;
        }

        int queryIdx = cleaned.indexOf('?');
        if (queryIdx >= 0) {
            cleaned = cleaned.substring(0, queryIdx);
        }
        int hashIdx = cleaned.indexOf('#');
        if (hashIdx >= 0) {
            cleaned = cleaned.substring(0, hashIdx);
        }

        // Take last path segment after '/' or '\'
        int lastSlash = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
        String fileName = lastSlash >= 0 ? cleaned.substring(lastSlash + 1) : cleaned;
        fileName = fileName.trim();
        if (fileName.isEmpty()) {
            return null;
        }

        // Safely URL-decode percent-encoded filenames (e.g. %20)
        if (fileName.contains("%")) {
            try {
                fileName = URLDecoder.decode(fileName, StandardCharsets.UTF_8);
            } catch (IllegalArgumentException ignored) {
                // Keep raw filename if malformed percent sequence
            }
        }

        // Remove known audio extension
        fileName = AUDIO_EXTENSION.matcher(fileName).replaceFirst("");
        // Normalize underscores to spaces
        fileName = fileName.replace('_', ' ').replaceAll("\\s+", " ").trim();
        // Strip leading track numbering like "01 - " or "01. "
        fileName = TRACK_NUMBER_PREFIX.matcher(fileName).replaceFirst("").trim();

        if (fileName.isEmpty()) {
            return null;
        }

        return splitArtistAndTitle(fileName);
    }

    static ArtistTitle splitArtistAndTitle(String text) {
        if (text == null || text.isBlank()) {
            return new ArtistTitle("", "");
        }
        String trimmed = text.trim();
        String[] separators = {" - ", " – ", " — "};
        for (String sep : separators) {
            int idx = trimmed.indexOf(sep);
            if (idx > 0 && idx + sep.length() < trimmed.length()) {
                String artist = PlaylistParserUtils.normalizeArtistList(trimmed.substring(0, idx));
                String title = trimmed.substring(idx + sep.length()).trim();
                if (!title.isEmpty()) {
                    return new ArtistTitle(artist, title);
                }
            }
        }
        return new ArtistTitle("", trimmed);
    }

    private void addTrack(List<ParsedTrackEntry> tracks, String title, String artist, Integer durationMs) {
        tracks.add(new ParsedTrackEntry(
                tracks.size(),
                PlaylistParserUtils.truncate(title, 512),
                PlaylistParserUtils.truncate(artist != null ? artist : "", 512),
                null,
                durationMs
        ));
    }

    private record PendingExtInf(String artist, String title, Integer durationMs) {}

    record ArtistTitle(String artist, String title) {}
}
