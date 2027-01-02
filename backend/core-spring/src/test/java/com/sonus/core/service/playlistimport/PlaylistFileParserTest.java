package com.sonus.core.service.playlistimport;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedPlaylistFile;
import com.sonus.core.dto.playlist.PlaylistImportDtos.ParsedTrackEntry;
import com.sonus.core.exception.BadRequestException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class PlaylistFileParserTest {

    private PlaylistFileParser parser;

    @BeforeEach
    void setUp() {
        parser = new PlaylistFileParser(
                new CsvPlaylistParser(),
                new M3uPlaylistParser(),
                new JsonPlaylistParser(new ObjectMapper())
        );
    }

    @Test
    void parsesExportifyCsvWithBomQuotesSemicolonArtistsAndMalformedRows() {
        String csv = "\uFEFF"
                + "Track URI,Track Name,Artist Name(s),Album Name,Duration (ms)\r\n"
                + "spotify:track:1,\"Get Lucky (feat. Pharrell Williams, Nile Rodgers)\",\"Daft Punk; Pharrell Williams; Nile Rodgers\",\"Random Access Memories\",369626\r\n"
                + "spotify:track:2,\"Hello, World\",Simple Artist,\"Album \"\"Deluxe\"\"\",8500\r\n"
                + "spotify:track:3,,Missing Title Artist,Some Album,120000\r\n"
                + "\r\n"
                + "spotify:track:4,Zażółć gęślą jaźń,\"Artysta 1, Artysta 2\",Polski Album,not-a-number\r\n";

        ParsedPlaylistFile parsed = parser.parse("exportify_spotify.csv", csv.getBytes(StandardCharsets.UTF_8));
        List<ParsedTrackEntry> tracks = parsed.tracks();

        assertThat(tracks).hasSize(3);

        assertThat(tracks.get(0).index()).isZero();
        assertThat(tracks.get(0).title()).isEqualTo("Get Lucky (feat. Pharrell Williams, Nile Rodgers)");
        assertThat(tracks.get(0).artist()).isEqualTo("Daft Punk, Pharrell Williams, Nile Rodgers");
        assertThat(tracks.get(0).album()).isEqualTo("Random Access Memories");
        assertThat(tracks.get(0).durationMs()).isEqualTo(369626);

        assertThat(tracks.get(1).index()).isEqualTo(1);
        assertThat(tracks.get(1).title()).isEqualTo("Hello, World");
        assertThat(tracks.get(1).artist()).isEqualTo("Simple Artist");
        assertThat(tracks.get(1).album()).isEqualTo("Album \"Deluxe\"");
        // Explicit Duration (ms) must NOT be scaled to seconds even when < 10_000
        assertThat(tracks.get(1).durationMs()).isEqualTo(8500);

        assertThat(tracks.get(2).index()).isEqualTo(2);
        assertThat(tracks.get(2).title()).isEqualTo("Zażółć gęślą jaźń");
        assertThat(tracks.get(2).artist()).isEqualTo("Artysta 1, Artysta 2");
        assertThat(tracks.get(2).durationMs()).isNull();
    }

    @Test
    void parsesSemicolonDelimitedCsvWithMmSsDuration() {
        String csv = "title;artist;album;duration\n"
                + "Blinding Lights;The Weeknd;After Hours;3:20\n"
                + "Midnight City;M83;;243\n"
                + "Only Title;;;\n";

        ParsedPlaylistFile parsed = parser.parse("european.CSV", csv.getBytes(StandardCharsets.UTF_8));
        List<ParsedTrackEntry> tracks = parsed.tracks();

        assertThat(tracks).hasSize(3);
        assertThat(tracks.get(0).title()).isEqualTo("Blinding Lights");
        assertThat(tracks.get(0).artist()).isEqualTo("The Weeknd");
        assertThat(tracks.get(0).album()).isEqualTo("After Hours");
        assertThat(tracks.get(0).durationMs()).isEqualTo(200_000);

        assertThat(tracks.get(1).title()).isEqualTo("Midnight City");
        assertThat(tracks.get(1).artist()).isEqualTo("M83");
        assertThat(tracks.get(1).album()).isNull();
        assertThat(tracks.get(1).durationMs()).isEqualTo(243_000);

        assertThat(tracks.get(2).title()).isEqualTo("Only Title");
        assertThat(tracks.get(2).artist()).isEmpty();
        assertThat(tracks.get(2).durationMs()).isNull();
    }

    @Test
    void rejectsCsvWithoutTitleColumn() {
        String csv = "artist,album\nDaft Punk,Discovery\n";
        assertThatThrownBy(() -> parser.parse("bad.csv", csv.getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(BadRequestException.class)
                .hasMessageContaining("title");
    }

    @Test
    void parsesM3u8WithExtInfCommentsAndFilenameFallback() {
        String m3u = "\uFEFF#EXTM3U\r\n"
                + "#PLAYLIST:Roadtrip Vibes\r\n"
                + "# Some random comment\r\n"
                + "#EXTINF:215,Daft Punk - Instant Crush\r\n"
                + "/music/daft_punk/instant_crush.mp3\r\n"
                + "#EXTGRP:Synthwave\r\n"
                + "C:\\Users\\Music\\01 - Kavinsky - Nightcall.flac\r\n"
                + "#EXTINF:-1,Just A Title Without Dash\r\n"
                + "http://example.com/audio/stream.mp3?token=123\r\n"
                + "/home/user/02. Tame_Impala_-_The_Less_I_Know_The_Better.m4a\r\n"
                + "#EXTINF:180.5,Orphan Artist - Trailing Track\r\n";

        ParsedPlaylistFile parsed = parser.parse("roadtrip.m3u8", m3u.getBytes(StandardCharsets.UTF_8));
        assertThat(parsed.suggestedName()).isEqualTo("Roadtrip Vibes");

        List<ParsedTrackEntry> tracks = parsed.tracks();
        assertThat(tracks).hasSize(5);

        assertThat(tracks.get(0).artist()).isEqualTo("Daft Punk");
        assertThat(tracks.get(0).title()).isEqualTo("Instant Crush");
        assertThat(tracks.get(0).durationMs()).isEqualTo(215_000);

        // Filename fallback with Windows path + track number prefix
        assertThat(tracks.get(1).artist()).isEqualTo("Kavinsky");
        assertThat(tracks.get(1).title()).isEqualTo("Nightcall");
        assertThat(tracks.get(1).durationMs()).isNull();

        // Negative EXTINF duration -> null, no dash -> title only
        assertThat(tracks.get(2).artist()).isEmpty();
        assertThat(tracks.get(2).title()).isEqualTo("Just A Title Without Dash");
        assertThat(tracks.get(2).durationMs()).isNull();

        // Underscores & numbered prefix
        assertThat(tracks.get(3).artist()).isEqualTo("Tame Impala");
        assertThat(tracks.get(3).title()).isEqualTo("The Less I Know The Better");

        // Trailing orphan #EXTINF
        assertThat(tracks.get(4).artist()).isEqualTo("Orphan Artist");
        assertThat(tracks.get(4).title()).isEqualTo("Trailing Track");
        assertThat(tracks.get(4).durationMs()).isEqualTo(180_500);
    }

    @Test
    void parsesJsonArrayAndObjectFormats() {
        String arrayJson = """
                [
                  { "title": "Starboy", "artist": "The Weeknd; Daft Punk", "album": "Starboy", "durationMs": 230453 },
                  { "title": "", "artist": "Ignored Bad Row" },
                  { "title": "Lose Yourself", "artists": ["Eminem"], "duration_ms": 326000 }
                ]
                """;

        ParsedPlaylistFile parsedArray = parser.parse("array.json", arrayJson.getBytes(StandardCharsets.UTF_8));
        assertThat(parsedArray.suggestedName()).isNull();
        assertThat(parsedArray.tracks()).hasSize(2);
        assertThat(parsedArray.tracks().get(0).artist()).isEqualTo("The Weeknd, Daft Punk");
        assertThat(parsedArray.tracks().get(0).durationMs()).isEqualTo(230453);
        assertThat(parsedArray.tracks().get(1).title()).isEqualTo("Lose Yourself");
        assertThat(parsedArray.tracks().get(1).artist()).isEqualTo("Eminem");

        String objectJson = """
                {
                  "name": "Late Night Backup",
                  "tracks": [
                    { "track": { "title": "Resonance", "artist": "HOME", "album": { "name": "Odyssey" }, "durationMs": 212000 } },
                    { "name": "After Dark", "artists": [{ "name": "Mr.Kitty" }], "duration": 259 }
                  ]
                }
                """;

        ParsedPlaylistFile parsedObj = parser.parse("backup.json", objectJson.getBytes(StandardCharsets.UTF_8));
        assertThat(parsedObj.suggestedName()).isEqualTo("Late Night Backup");
        assertThat(parsedObj.tracks()).hasSize(2);
        assertThat(parsedObj.tracks().get(0).title()).isEqualTo("Resonance");
        assertThat(parsedObj.tracks().get(0).album()).isEqualTo("Odyssey");
        assertThat(parsedObj.tracks().get(1).title()).isEqualTo("After Dark");
        assertThat(parsedObj.tracks().get(1).artist()).isEqualTo("Mr.Kitty");
        assertThat(parsedObj.tracks().get(1).durationMs()).isEqualTo(259_000);
    }

    @Test
    void rejectsUnsupportedExtensionAndInvalidUtf8Bytes() {
        assertThatThrownBy(() -> parser.parse("malware.exe", "title,artist\nA,B".getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(BadRequestException.class)
                .hasMessageContaining("Unsupported file format");

        // Invalid UTF-8 byte sequence (0xFF 0xFE)
        byte[] invalidUtf8 = new byte[]{(byte) 0xFF, (byte) 0xFE, 0x00, 0x41};
        assertThatThrownBy(() -> parser.parse("broken.csv", invalidUtf8))
                .isInstanceOf(BadRequestException.class)
                .hasMessageContaining("UTF-8");
    }

    @Test
    void derivesCleanPlaylistNameFromFilenameWithoutPathTraversal() {
        assertThat(parser.derivePlaylistNameFromFileName("../../etc/my_chill_mix.csv"))
                .isEqualTo("my chill mix");
        assertThat(parser.sanitizeDisplayFileName("C:\\Temp\\export.m3u8"))
                .isEqualTo("export.m3u8");
    }
}
