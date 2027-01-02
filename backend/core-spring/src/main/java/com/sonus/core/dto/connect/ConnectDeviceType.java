package com.sonus.core.dto.connect;

import com.fasterxml.jackson.annotation.JsonCreator;

public enum ConnectDeviceType {
    DESKTOP,
    MOBILE,
    TV;

    @JsonCreator
    public static ConnectDeviceType fromValue(String raw) {
        if (raw == null || raw.isBlank()) {
            return DESKTOP;
        }
        String normalized = raw.trim().toUpperCase();
        return switch (normalized) {
            case "DESKTOP", "SONUS_DESKTOP", "WEB" -> DESKTOP;
            case "MOBILE", "SONUS_MOBILE", "ANDROID", "IOS" -> MOBILE;
            case "TV", "CHROMECAST", "DLNA", "SMART_TV" -> TV;
            default -> DESKTOP;
        };
    }
}
