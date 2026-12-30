package com.sonus.core.connect;

import com.sonus.core.dto.connect.ConnectDeviceType;
import com.sonus.core.dto.connect.ConnectDtos.ConnectCommandMessage;
import com.sonus.core.dto.connect.ConnectDtos.ConnectDeviceDto;
import com.sonus.core.dto.connect.ConnectDtos.PlaybackStateUpdateMessage;
import com.sonus.core.dto.connect.ConnectDtos.RegisterDeviceRequest;
import com.sonus.core.dto.connect.ConnectDtos.SessionDevicesSnapshot;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

/**
 * In-memory per-user Sonus Connect session registry.
 * Tracks online devices, heartbeats (15s interval, 45s offline TTL), active playback device,
 * trusted device IDs, and latest playback state snapshot.
 */
@Service
public class ConnectSessionRegistry {

    private static final Logger log = LoggerFactory.getLogger(ConnectSessionRegistry.class);
    static final long DEVICE_TTL_MS = 45_000L;

    public static final String DEST_DEVICES = "/queue/connect/devices";
    public static final String DEST_COMMANDS = "/queue/connect/commands";
    public static final String DEST_STATE = "/queue/connect/state";

    private final SimpMessagingTemplate messagingTemplate;
    private final ConcurrentHashMap<UUID, UserSessionState> sessionsByUser = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, SessionDeviceRef> sessionIndex = new ConcurrentHashMap<>();

    public ConnectSessionRegistry(SimpMessagingTemplate messagingTemplate) {
        this.messagingTemplate = messagingTemplate;
    }

    public SessionDevicesSnapshot registerDevice(UUID userId, String stompSessionId, RegisterDeviceRequest req) {
        if (req == null || req.deviceId() == null || req.deviceId().isBlank()) {
            return getSnapshot(userId);
        }

        String deviceId = req.deviceId().trim();
        String deviceName = (req.deviceName() != null && !req.deviceName().isBlank())
                ? req.deviceName().trim()
                : "Sonus Device";
        ConnectDeviceType type = req.type() != null ? req.type() : ConnectDeviceType.SONUS_DESKTOP;
        String platform = (req.platform() != null && !req.platform().isBlank()) ? req.platform().trim() : "unknown";
        List<String> capabilities = req.capabilities() != null ? List.copyOf(req.capabilities()) : List.of();
        long now = Instant.now().toEpochMilli();

        UserSessionState userState = sessionsByUser.computeIfAbsent(userId, ignored -> new UserSessionState());

        synchronized (userState) {
            if (req.trustedDeviceIds() != null) {
                for (String trustedId : req.trustedDeviceIds()) {
                    if (trustedId != null && !trustedId.isBlank()) {
                        userState.trustedDeviceIds.add(trustedId.trim());
                    }
                }
            }

            RegisteredDevice existing = userState.devices.get(deviceId);
            if (existing != null && existing.stompSessionId != null && !existing.stompSessionId.equals(stompSessionId)) {
                sessionIndex.remove(existing.stompSessionId);
            }

            RegisteredDevice device = new RegisteredDevice(
                    deviceId,
                    deviceName,
                    type,
                    platform,
                    capabilities,
                    stompSessionId,
                    now
            );
            userState.devices.put(deviceId, device);
            if (stompSessionId != null && !stompSessionId.isBlank()) {
                sessionIndex.put(stompSessionId, new SessionDeviceRef(userId, deviceId));
            }
        }

        SessionDevicesSnapshot snapshot = getSnapshot(userId);
        broadcastDevices(userId, snapshot);
        log.info(
                "Registered Sonus Connect device {} ({}) for user {} (online={})",
                deviceId,
                type,
                userId,
                snapshot.devices().size()
        );
        return snapshot;
    }

    public void heartbeat(UUID userId, String deviceId) {
        if (deviceId == null || deviceId.isBlank()) {
            return;
        }
        UserSessionState userState = sessionsByUser.get(userId);
        if (userState == null) {
            return;
        }
        synchronized (userState) {
            RegisteredDevice device = userState.devices.get(deviceId.trim());
            if (device != null) {
                device.lastSeenAt = Instant.now().toEpochMilli();
            }
        }
    }

    public SessionDevicesSnapshot setDeviceTrusted(UUID userId, String deviceId, boolean trusted) {
        if (deviceId == null || deviceId.isBlank()) {
            return getSnapshot(userId);
        }
        UserSessionState userState = sessionsByUser.computeIfAbsent(userId, ignored -> new UserSessionState());
        synchronized (userState) {
            if (trusted) {
                userState.trustedDeviceIds.add(deviceId.trim());
            } else {
                userState.trustedDeviceIds.remove(deviceId.trim());
            }
        }
        SessionDevicesSnapshot snapshot = getSnapshot(userId);
        broadcastDevices(userId, snapshot);
        return snapshot;
    }

    public void routeCommand(UUID userId, ConnectCommandMessage incoming) {
        if (incoming == null || incoming.action() == null || incoming.action().isBlank()) {
            return;
        }

        long now = Instant.now().toEpochMilli();
        String action = incoming.action().trim().toUpperCase();
        String targetDeviceId = incoming.targetDeviceId() != null ? incoming.targetDeviceId().trim() : null;
        String fromDeviceId = incoming.fromDeviceId() != null ? incoming.fromDeviceId().trim() : null;

        ConnectCommandMessage normalized = new ConnectCommandMessage(
                fromDeviceId,
                targetDeviceId,
                action,
                incoming.payload() != null ? incoming.payload() : Map.of(),
                incoming.timestamp() != null ? incoming.timestamp() : now
        );

        String previousActiveDeviceToPause = null;
        boolean devicesChanged = false;

        UserSessionState userState = sessionsByUser.computeIfAbsent(userId, ignored -> new UserSessionState());
        synchronized (userState) {
            if (("TRANSFER_PLAYBACK".equals(action) || "PLAY_TRACK".equals(action))
                    && targetDeviceId != null && !targetDeviceId.isBlank()) {
                if (userState.activeDeviceId != null && !userState.activeDeviceId.equals(targetDeviceId)) {
                    previousActiveDeviceToPause = userState.activeDeviceId;
                }
                if (!targetDeviceId.equals(userState.activeDeviceId)) {
                    userState.activeDeviceId = targetDeviceId;
                    devicesChanged = true;
                }
            } else if ("PAIR_APPROVED".equals(action) && fromDeviceId != null && !fromDeviceId.isBlank()) {
                if (targetDeviceId != null && !targetDeviceId.isBlank()) {
                    userState.trustedDeviceIds.add(targetDeviceId);
                    devicesChanged = true;
                }
            }
        }

        // Prevent dual playback: automatically pause previous active device when transferring playback
        if (previousActiveDeviceToPause != null) {
            ConnectCommandMessage pausePrevious = new ConnectCommandMessage(
                    fromDeviceId,
                    previousActiveDeviceToPause,
                    "PAUSE",
                    Map.of("reason", "TRANSFERRED_TO_ANOTHER_DEVICE", "newActiveDeviceId", targetDeviceId),
                    now
            );
            messagingTemplate.convertAndSendToUser(userId.toString(), DEST_COMMANDS, pausePrevious);
        }

        messagingTemplate.convertAndSendToUser(userId.toString(), DEST_COMMANDS, normalized);

        if (devicesChanged) {
            broadcastDevices(userId, getSnapshot(userId));
        }
    }

    public void handlePlaybackState(UUID userId, PlaybackStateUpdateMessage incoming) {
        if (incoming == null || incoming.deviceId() == null || incoming.deviceId().isBlank()) {
            return;
        }
        long now = Instant.now().toEpochMilli();
        String deviceId = incoming.deviceId().trim();
        PlaybackStateUpdateMessage stamped = new PlaybackStateUpdateMessage(
                deviceId,
                incoming.isActive(),
                incoming.isPlaying(),
                incoming.currentTrack(),
                Math.max(0L, incoming.positionMs()),
                Math.max(0L, incoming.durationMs()),
                Math.max(0.0, Math.min(1.0, incoming.volume())),
                incoming.queue(),
                incoming.currentIndex(),
                incoming.repeatMode(),
                incoming.shuffle(),
                incoming.autoplayEnabled(),
                incoming.updatedAt() != null ? incoming.updatedAt() : now
        );

        boolean activeChanged = false;
        UserSessionState userState = sessionsByUser.computeIfAbsent(userId, ignored -> new UserSessionState());
        synchronized (userState) {
            RegisteredDevice device = userState.devices.get(deviceId);
            if (device != null) {
                device.lastSeenAt = now;
            }
            if (Boolean.TRUE.equals(stamped.isActive()) || stamped.isPlaying()) {
                if (!deviceId.equals(userState.activeDeviceId)) {
                    userState.activeDeviceId = deviceId;
                    activeChanged = true;
                }
                userState.latestPlaybackState = stamped;
            } else if (deviceId.equals(userState.activeDeviceId)) {
                userState.latestPlaybackState = stamped;
            }
        }

        messagingTemplate.convertAndSendToUser(userId.toString(), DEST_STATE, stamped);
        if (activeChanged) {
            broadcastDevices(userId, getSnapshot(userId));
        }
    }

    public SessionDevicesSnapshot getSnapshot(UUID userId) {
        UserSessionState userState = sessionsByUser.get(userId);
        if (userState == null) {
            return SessionDevicesSnapshot.empty(userId);
        }
        long now = Instant.now().toEpochMilli();
        synchronized (userState) {
            List<ConnectDeviceDto> dtos = new ArrayList<>();
            for (RegisteredDevice device : userState.devices.values()) {
                boolean online = (now - device.lastSeenAt) <= DEVICE_TTL_MS;
                if (!online) {
                    continue;
                }
                dtos.add(new ConnectDeviceDto(
                        device.deviceId,
                        device.deviceName,
                        device.type,
                        device.platform,
                        true,
                        device.deviceId.equals(userState.activeDeviceId),
                        userState.trustedDeviceIds.contains(device.deviceId),
                        device.lastSeenAt,
                        device.capabilities
                ));
            }
            dtos.sort(Comparator.comparing(ConnectDeviceDto::deviceName, String.CASE_INSENSITIVE_ORDER));
            return new SessionDevicesSnapshot(
                    userId,
                    userState.activeDeviceId,
                    dtos,
                    List.copyOf(userState.trustedDeviceIds),
                    userState.latestPlaybackState,
                    now
            );
        }
    }

    @EventListener
    public void handleSessionDisconnect(SessionDisconnectEvent event) {
        String stompSessionId = event.getSessionId();
        if (stompSessionId == null) {
            return;
        }
        SessionDeviceRef ref = sessionIndex.remove(stompSessionId);
        if (ref == null) {
            return;
        }
        UserSessionState userState = sessionsByUser.get(ref.userId());
        if (userState == null) {
            return;
        }
        boolean removed = false;
        synchronized (userState) {
            RegisteredDevice existing = userState.devices.get(ref.deviceId());
            if (existing != null && stompSessionId.equals(existing.stompSessionId)) {
                userState.devices.remove(ref.deviceId());
                if (ref.deviceId().equals(userState.activeDeviceId)) {
                    userState.activeDeviceId = null;
                }
                removed = true;
            }
        }
        if (removed) {
            broadcastDevices(ref.userId(), getSnapshot(ref.userId()));
            log.info("Disconnected Sonus Connect device {} for user {}", ref.deviceId(), ref.userId());
        }
    }

    @Scheduled(fixedDelay = 15_000L)
    public void pruneExpiredDevices() {
        long now = Instant.now().toEpochMilli();
        for (Map.Entry<UUID, UserSessionState> entry : sessionsByUser.entrySet()) {
            UUID userId = entry.getKey();
            UserSessionState userState = entry.getValue();
            boolean changed = false;
            synchronized (userState) {
                var iterator = userState.devices.entrySet().iterator();
                while (iterator.hasNext()) {
                    Map.Entry<String, RegisteredDevice> devEntry = iterator.next();
                    RegisteredDevice device = devEntry.getValue();
                    if ((now - device.lastSeenAt) > DEVICE_TTL_MS) {
                        if (device.stompSessionId != null) {
                            sessionIndex.remove(device.stompSessionId);
                        }
                        if (device.deviceId.equals(userState.activeDeviceId)) {
                            userState.activeDeviceId = null;
                        }
                        iterator.remove();
                        changed = true;
                    }
                }
            }
            if (changed) {
                broadcastDevices(userId, getSnapshot(userId));
            }
        }
    }

    private void broadcastDevices(UUID userId, SessionDevicesSnapshot snapshot) {
        messagingTemplate.convertAndSendToUser(userId.toString(), DEST_DEVICES, snapshot);
    }

    private record SessionDeviceRef(UUID userId, String deviceId) {
    }

    private static final class RegisteredDevice {
        final String deviceId;
        final String deviceName;
        final ConnectDeviceType type;
        final String platform;
        final List<String> capabilities;
        final String stompSessionId;
        volatile long lastSeenAt;

        RegisteredDevice(
                String deviceId,
                String deviceName,
                ConnectDeviceType type,
                String platform,
                List<String> capabilities,
                String stompSessionId,
                long lastSeenAt
        ) {
            this.deviceId = deviceId;
            this.deviceName = deviceName;
            this.type = type;
            this.platform = platform;
            this.capabilities = capabilities;
            this.stompSessionId = stompSessionId;
            this.lastSeenAt = lastSeenAt;
        }
    }

    private static final class UserSessionState {
        final ConcurrentHashMap<String, RegisteredDevice> devices = new ConcurrentHashMap<>();
        final Set<String> trustedDeviceIds = ConcurrentHashMap.newKeySet();
        volatile String activeDeviceId;
        volatile PlaybackStateUpdateMessage latestPlaybackState;
    }
}
