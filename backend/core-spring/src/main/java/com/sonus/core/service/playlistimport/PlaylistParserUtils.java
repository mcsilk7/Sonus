package com.sonus.core.service.playlistimport;

import java.util.ArrayList;
import java.util.List;

final class PlaylistParserUtils {

    private PlaylistParserUtils() {
    }

    static String normalizeArtistList(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String trimmed = raw.trim();
        if (trimmed.contains(";")) {
            String[] parts = trimmed.split(";");
            List<String> cleaned = new ArrayList<>();
            for (String part : parts) {
                String p = part.trim();
                if (!p.isEmpty()) {
                    cleaned.add(p);
                }
            }
            return String.join(", ", cleaned);
        }
        return trimmed.replaceAll("\\s*,\\s*", ", ").replaceAll("\\s+", " ").trim();
    }

    enum DurationUnit {
        MILLISECONDS,
        SECONDS,
        AUTO
    }

    static Integer parseDurationMs(String raw, DurationUnit unit) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();

        // Support mm:ss or hh:mm:ss
        if (trimmed.contains(":")) {
            String[] parts = trimmed.split(":");
            try {
                if (parts.length == 2) {
                    long minutes = Long.parseLong(parts[0].trim());
                    double seconds = Double.parseDouble(parts[1].trim());
                    long totalMs = Math.round((minutes * 60.0 + seconds) * 1000.0);
                    return totalMs > 0 ? (int) Math.min(totalMs, Integer.MAX_VALUE) : null;
                }
                if (parts.length == 3) {
                    long hours = Long.parseLong(parts[0].trim());
                    long minutes = Long.parseLong(parts[1].trim());
                    double seconds = Double.parseDouble(parts[2].trim());
                    long totalMs = Math.round((hours * 3600.0 + minutes * 60.0 + seconds) * 1000.0);
                    return totalMs > 0 ? (int) Math.min(totalMs, Integer.MAX_VALUE) : null;
                }
            } catch (NumberFormatException ignored) {
                return null;
            }
        }

        try {
            double val = Double.parseDouble(trimmed.replace(',', '.'));
            if (val <= 0) {
                return null;
            }
            return switch (unit) {
                case MILLISECONDS -> (int) Math.min(Math.round(val), Integer.MAX_VALUE);
                case SECONDS -> (int) Math.min(Math.round(val * 1000.0), Integer.MAX_VALUE);
                case AUTO -> val < 10_000
                        ? (int) Math.round(val * 1000.0)
                        : (int) Math.min(Math.round(val), Integer.MAX_VALUE);
            };
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    static String blankToNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.trim();
    }

    static String truncate(String value, int maxLen) {
        if (value == null) {
            return null;
        }
        return value.length() <= maxLen ? value : value.substring(0, maxLen);
    }
}
