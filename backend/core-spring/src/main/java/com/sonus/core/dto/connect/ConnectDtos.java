package com.sonus.core.dto.connect;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class ConnectDtos {

    private ConnectDtos() {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ConnectDeviceDto(
            String deviceId,
            String name,
            ConnectDeviceType type,
            String platform,
            boolean isActive,
            long lastSeenAt
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record RegisterDeviceRequest(
            String deviceId,
            @JsonAlias("deviceName") String name,
            ConnectDeviceType type,
            String platform
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record HeartbeatRequest(
            String deviceId
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ConnectCommandMessage(
            String fromDeviceId,
            String targetDeviceId,
            String action,
            Map<String, Object> payload,
            Long timestamp
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record StateUpdateRequest(
            String deviceId,
            List<Map<String, Object>> queue,
            Integer currentIndex,
            String currentTrackId,
            Map<String, Object> currentTrack,
            Long positionMs,
            Long durationMs,
            Boolean isPlaying,
            Double volume,
            String repeatMode,
            Boolean shuffle,
            Boolean autoplayEnabled,
            Long updatedAt
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ConnectSessionStateDto(
            UUID userId,
            String activeDeviceId,
            List<Map<String, Object>> queue,
            int currentIndex,
            String currentTrackId,
            Map<String, Object> currentTrack,
            long positionMs,
            long durationMs,
            boolean isPlaying,
            double volume,
            String repeatMode,
            boolean shuffle,
            boolean autoplayEnabled,
            long updatedAt
    ) {
        public static ConnectSessionStateDto empty(UUID userId) {
            return new ConnectSessionStateDto(
                    userId,
                    null,
                    List.of(),
                    0,
                    null,
                    null,
                    0L,
                    0L,
                    false,
                    0.85,
                    "OFF",
                    false,
                    true,
                    Instant.now().toEpochMilli()
            );
        }
    }

    public record ConnectDevicesMessage(
            UUID userId,
            String activeDeviceId,
            List<ConnectDeviceDto> devices,
            long updatedAt
    ) {
    }

    public record ConnectStateResponse(
            ConnectSessionStateDto session,
            List<ConnectDeviceDto> devices,
            long updatedAt
    ) {
    }
}
