package com.sonus.core.service.playlistimport;

import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedPlaylistFile;
import com.sonus.core.exception.BadRequestException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * In-memory coordinator for playlist file parsing (.csv, .m3u, .m3u8, .json).
 * Enforces supported extension and strict UTF-8 decoding (with optional UTF-8 BOM).
 */
@Component
public class PlaylistFileParser {

    public static final Set<String> SUPPORTED_EXTENSIONS = Set.of("csv", "m3u", "m3u8", "json");

    private final CsvPlaylistParser csvParser;
    private final M3uPlaylistParser m3uParser;
    private final JsonPlaylistParser jsonParser;

    public PlaylistFileParser(
            CsvPlaylistParser csvParser,
            M3uPlaylistParser m3uParser,
            JsonPlaylistParser jsonParser
    ) {
        this.csvParser = csvParser;
        this.m3uParser = m3uParser;
        this.jsonParser = jsonParser;
    }

    public ParsedPlaylistFile parse(String originalFileName, byte[] rawBytes) {
        String extension = extractAndValidateExtension(originalFileName);
        if (rawBytes == null || rawBytes.length == 0) {
            throw new BadRequestException("Uploaded playlist file is empty");
        }

        String text = decodeStrictUtf8(rawBytes);

        return switch (extension) {
            case "csv" -> csvParser.parse(text);
            case "m3u", "m3u8" -> m3uParser.parse(text);
            case "json" -> jsonParser.parse(text);
            default -> throw new BadRequestException(
                    "Unsupported file format '." + extension + "'. Allowed formats: .csv, .m3u, .m3u8, .json"
            );
        };
    }

    public String extractAndValidateExtension(String originalFileName) {
        String baseName = stripDirectory(originalFileName);
        if (baseName.isEmpty()) {
            throw new BadRequestException("Uploaded file must have a valid filename with extension (.csv, .m3u, .m3u8, .json)");
        }
        int dotIdx = baseName.lastIndexOf('.');
        if (dotIdx <= 0 || dotIdx == baseName.length() - 1) {
            throw new BadRequestException("Uploaded file must have a supported extension (.csv, .m3u, .m3u8, .json)");
        }
        String ext = baseName.substring(dotIdx + 1).toLowerCase(Locale.ROOT);
        if (!SUPPORTED_EXTENSIONS.contains(ext)) {
            throw new BadRequestException(
                    "Unsupported file format '." + ext + "'. Allowed formats: .csv, .m3u, .m3u8, .json"
            );
        }
        return ext;
    }

    public String derivePlaylistNameFromFileName(String originalFileName) {
        String baseName = stripDirectory(originalFileName);
        int dotIdx = baseName.lastIndexOf('.');
        String stem = dotIdx > 0 ? baseName.substring(0, dotIdx) : baseName;
        String cleaned = stem
                .replace('_', ' ')
                .replaceAll("[\\p{Cntrl}]", "")
                .replaceAll("\\s+", " ")
                .trim();
        if (cleaned.isEmpty()) {
            return "Imported Playlist";
        }
        return PlaylistParserUtils.truncate(cleaned, 255);
    }

    public String sanitizeDisplayFileName(String originalFileName) {
        String baseName = stripDirectory(originalFileName)
                .replaceAll("[\\p{Cntrl}]", "")
                .trim();
        if (baseName.isEmpty()) {
            return "playlist";
        }
        return PlaylistParserUtils.truncate(baseName, 255);
    }

    static String decodeStrictUtf8(byte[] rawBytes) {
        CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
        try {
            String decoded = decoder.decode(ByteBuffer.wrap(rawBytes)).toString();
            if (!decoded.isEmpty() && decoded.charAt(0) == '\uFEFF') {
                return decoded.substring(1);
            }
            return decoded;
        } catch (CharacterCodingException ex) {
            throw new BadRequestException("Uploaded file must be valid UTF-8 encoded text");
        }
    }

    private static String stripDirectory(String rawPath) {
        if (rawPath == null) {
            return "";
        }
        String trimmed = rawPath.trim();
        int lastSlash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
        return lastSlash >= 0 ? trimmed.substring(lastSlash + 1) : trimmed;
    }
}
