package com.sonus.core.service.playlistimport;

import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedPlaylistFile;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedTrackEntry;
import com.sonus.core.exception.BadRequestException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Pure RFC-4180 CSV parser supporting Exportify/Spotify exports and simple
 * {@code title,artist} files with auto-detected {@code ,}, {@code ;}, or {@code \t} delimiters.
 */
@Component
public class CsvPlaylistParser {

    public ParsedPlaylistFile parse(String content) {
        if (content == null || content.isBlank()) {
            return new ParsedPlaylistFile(null, List.of());
        }

        char delimiter = detectDelimiter(content);
        List<List<String>> rows = parseRows(content, delimiter);

        int headerRowIdx = -1;
        for (int i = 0; i < rows.size(); i++) {
            if (!isBlankRow(rows.get(i))) {
                headerRowIdx = i;
                break;
            }
        }
        if (headerRowIdx < 0) {
            return new ParsedPlaylistFile(null, List.of());
        }

        List<String> header = rows.get(headerRowIdx);
        ColumnMapping mapping = resolveColumns(header);
        if (mapping.titleCol < 0) {
            throw new BadRequestException(
                    "CSV header must contain a track title column (e.g. 'Track Name' or 'title')"
            );
        }

        List<ParsedTrackEntry> tracks = new ArrayList<>();
        for (int i = headerRowIdx + 1; i < rows.size(); i++) {
            List<String> row = rows.get(i);
            if (isBlankRow(row)) {
                continue;
            }

            String title = cell(row, mapping.titleCol);
            if (title.isEmpty()) {
                continue;
            }

            String rawArtist = mapping.artistCol >= 0 ? cell(row, mapping.artistCol) : "";
            String artist = PlaylistParserUtils.normalizeArtistList(rawArtist);
            String album = mapping.albumCol >= 0 ? PlaylistParserUtils.blankToNull(cell(row, mapping.albumCol)) : null;
            Integer durationMs = mapping.durationCol >= 0
                    ? PlaylistParserUtils.parseDurationMs(cell(row, mapping.durationCol), mapping.durationUnit)
                    : null;

            tracks.add(new ParsedTrackEntry(
                    tracks.size(),
                    PlaylistParserUtils.truncate(title, 512),
                    PlaylistParserUtils.truncate(artist, 512),
                    PlaylistParserUtils.truncate(album, 512),
                    durationMs
            ));
        }

        return new ParsedPlaylistFile(null, tracks);
    }

    static char detectDelimiter(String content) {
        // Inspect the first non-blank line outside double quotes
        int len = content.length();
        int i = 0;
        while (i < len && (content.charAt(i) == '\r' || content.charAt(i) == '\n' || content.charAt(i) == ' ')) {
            i++;
        }

        int commas = 0;
        int semicolons = 0;
        int tabs = 0;
        boolean inQuotes = false;

        for (; i < len; i++) {
            char c = content.charAt(i);
            if (c == '"') {
                if (inQuotes && i + 1 < len && content.charAt(i + 1) == '"') {
                    i++;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (!inQuotes) {
                if (c == '\r' || c == '\n') {
                    break;
                }
                if (c == ',') {
                    commas++;
                } else if (c == ';') {
                    semicolons++;
                } else if (c == '\t') {
                    tabs++;
                }
            }
        }

        if (semicolons > commas && semicolons >= tabs) {
            return ';';
        }
        if (tabs > commas && tabs > semicolons) {
            return '\t';
        }
        return ',';
    }

    static List<List<String>> parseRows(String content, char delimiter) {
        List<List<String>> rows = new ArrayList<>();
        List<String> currentRow = new ArrayList<>();
        StringBuilder field = new StringBuilder();
        boolean inQuotes = false;
        int len = content.length();

        for (int i = 0; i < len; i++) {
            char c = content.charAt(i);
            if (inQuotes) {
                if (c == '"') {
                    if (i + 1 < len && content.charAt(i + 1) == '"') {
                        field.append('"');
                        i++;
                    } else {
                        inQuotes = false;
                    }
                } else {
                    field.append(c);
                }
            } else {
                if (c == '"' && field.isEmpty()) {
                    inQuotes = true;
                } else if (c == delimiter) {
                    currentRow.add(field.toString().trim());
                    field.setLength(0);
                } else if (c == '\r') {
                    if (i + 1 < len && content.charAt(i + 1) == '\n') {
                        i++;
                    }
                    currentRow.add(field.toString().trim());
                    field.setLength(0);
                    rows.add(currentRow);
                    currentRow = new ArrayList<>();
                } else if (c == '\n') {
                    currentRow.add(field.toString().trim());
                    field.setLength(0);
                    rows.add(currentRow);
                    currentRow = new ArrayList<>();
                } else {
                    field.append(c);
                }
            }
        }

        if (!field.isEmpty() || !currentRow.isEmpty()) {
            currentRow.add(field.toString().trim());
            rows.add(currentRow);
        }
        return rows;
    }

    private ColumnMapping resolveColumns(List<String> header) {
        Map<String, Integer> normalized = new HashMap<>();
        for (int i = 0; i < header.size(); i++) {
            String key = normalizeHeader(header.get(i));
            if (!key.isEmpty()) {
                normalized.putIfAbsent(key, i);
            }
        }

        int titleCol = firstMatch(normalized,
                "track name", "title", "track title", "song name", "song", "track", "name");
        int artistCol = firstMatch(normalized,
                "artist name(s)", "artist names", "artist name", "artists", "artist(s)", "artist", "performer");
        int albumCol = firstMatch(normalized,
                "album name", "album", "album title");

        int durationMsCol = firstMatch(normalized,
                "duration (ms)", "duration ms", "durationms", "track duration (ms)", "length (ms)", "length ms");
        int durationSecCol = firstMatch(normalized,
                "duration (s)", "duration (sec)", "duration sec", "duration seconds", "length (s)", "seconds");
        int durationGenericCol = firstMatch(normalized, "duration", "length", "time");

        int durationCol = -1;
        PlaylistParserUtils.DurationUnit durationUnit = PlaylistParserUtils.DurationUnit.AUTO;
        if (durationMsCol >= 0) {
            durationCol = durationMsCol;
            durationUnit = PlaylistParserUtils.DurationUnit.MILLISECONDS;
        } else if (durationSecCol >= 0) {
            durationCol = durationSecCol;
            durationUnit = PlaylistParserUtils.DurationUnit.SECONDS;
        } else if (durationGenericCol >= 0) {
            durationCol = durationGenericCol;
            durationUnit = PlaylistParserUtils.DurationUnit.AUTO;
        }

        return new ColumnMapping(titleCol, artistCol, albumCol, durationCol, durationUnit);
    }

    private static int firstMatch(Map<String, Integer> normalized, String... candidates) {
        for (String candidate : candidates) {
            Integer idx = normalized.get(candidate);
            if (idx != null) {
                return idx;
            }
        }
        return -1;
    }

    private static String normalizeHeader(String raw) {
        if (raw == null) {
            return "";
        }
        String cleaned = raw.replace("\uFEFF", "")
                .trim()
                .toLowerCase(Locale.ROOT)
                .replace('_', ' ')
                .replace('-', ' ');
        return cleaned.replaceAll("\\s+", " ");
    }

    private static boolean isBlankRow(List<String> row) {
        for (String cell : row) {
            if (cell != null && !cell.isBlank()) {
                return false;
            }
        }
        return true;
    }

    private static String cell(List<String> row, int index) {
        if (index < 0 || index >= row.size()) {
            return "";
        }
        String val = row.get(index);
        return val != null ? val.trim() : "";
    }

    private record ColumnMapping(
            int titleCol,
            int artistCol,
            int albumCol,
            int durationCol,
            PlaylistParserUtils.DurationUnit durationUnit
    ) {}
}
