package com.sonus.core.dto.connect;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class ConnectDtos {

    private ConnectDtos() {
    }

    public record ConnectDeviceDto(
            String deviceId,
            String deviceName,
            ConnectDeviceType type,
            String platform,
            boolean isOnline,
            boolean isActive,
            boolean trusted,
            long lastSeenAt,
            List<String> capabilities
    ) {
    }

    public record RegisterDeviceRequest(
            String deviceId,
            String deviceName,
            ConnectDeviceType type,
            String platform,
            List<String> capabilities,
            List<String> trustedDeviceIds
    ) {
    }

    public record HeartbeatRequest(
            String deviceId
    ) {
    }

    public record TrustDeviceRequest(
            String deviceId,
            boolean trusted
    ) {
    }

    public record ConnectCommandMessage(
            String fromDeviceId,
            String targetDeviceId,
            String action,
            Map<String, Object> payload,
            Long timestamp
    ) {
    }

    public record PlaybackStateUpdateMessage(
            String deviceId,
            Boolean isActive,
            boolean isPlaying,
            Map<String, Object> currentTrack,
            long positionMs,
            long durationMs,
            double volume,
            List<Map<String, Object>> queue,
            Integer currentIndex,
            String repeatMode,
            Boolean shuffle,
            Boolean autoplayEnabled,
            Long updatedAt
    ) {
    }

    public record SessionDevicesSnapshot(
            UUID userId,
            String activeDeviceId,
            List<ConnectDeviceDto> devices,
            List<String> trustedDeviceIds,
            PlaybackStateUpdateMessage playbackState,
            long updatedAt
    ) {
        public static SessionDevicesSnapshot empty(UUID userId) {
            return new SessionDevicesSnapshot(
                    userId,
                    null,
                    List.of(),
                    List.of(),
                    null,
                    Instant.now().toEpochMilli()
            );
        }
    }
}
