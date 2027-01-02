package com.sonus.core.connect;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sonus.core.dto.connect.ConnectDeviceType;
import com.sonus.core.dto.connect.ConnectDtos.ConnectCommandMessage;
import com.sonus.core.dto.connect.ConnectDtos.ConnectDeviceDto;
import com.sonus.core.dto.connect.ConnectDtos.ConnectDevicesMessage;
import com.sonus.core.dto.connect.ConnectDtos.ConnectSessionStateDto;
import com.sonus.core.dto.connect.ConnectDtos.ConnectStateResponse;
import com.sonus.core.dto.connect.ConnectDtos.RegisterDeviceRequest;
import com.sonus.core.dto.connect.ConnectDtos.StateUpdateRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

/**
 * Sonus Connect 2.0 (Cloud Session Hub) backed by Redis.
 *
 * Redis key layout:
 * - Session source of truth: {@code sonus:session:{userId}} (JSON, TTL 24h)
 * - Online device entry:     {@code sonus:devices:{userId}:{deviceId}} (JSON, TTL 30s, refreshed every 15s)
 * - Per-user device index:   {@code sonus:devices:index:{userId}} (Redis Set of deviceIds)
 */
@Service
public class ConnectSessionService {

    private static final Logger log = LoggerFactory.getLogger(ConnectSessionService.class);

    public static final String DEST_DEVICES = "/queue/connect/devices";
    public static final String DEST_COMMANDS = "/queue/connect/commands";
    public static final String DEST_STATE = "/queue/connect/state";

    static final Duration DEVICE_TTL = Duration.ofSeconds(30);
    static final Duration SESSION_TTL = Duration.ofHours(24);
    private static final int MAX_SYNCED_QUEUE_SIZE = 120;

    private final StringRedisTemplate redisTemplate;
    private final ObjectMapper objectMapper;
    private final SimpMessagingTemplate messagingTemplate;

    private final ConcurrentHashMap<String, SessionDeviceRef> stompSessionIndex = new ConcurrentHashMap<>();
    private final Set<UUID> watchedUsers = ConcurrentHashMap.newKeySet();
    private final ConcurrentHashMap<UUID, Object> userLocks = new ConcurrentHashMap<>();

    public ConnectSessionService(
            StringRedisTemplate redisTemplate,
            ObjectMapper objectMapper,
            SimpMessagingTemplate messagingTemplate
    ) {
        this.redisTemplate = redisTemplate;
        this.objectMapper = objectMapper;
        this.messagingTemplate = messagingTemplate;
    }

    public ConnectStateResponse getStateResponse(UUID userId) {
        long now = Instant.now().toEpochMilli();
        ConnectSessionStateDto session = loadSession(userId);
        String activeId = session.activeDeviceId();
        List<ConnectDeviceDto> devices = listOnlineDevices(userId, activeId);
        if (activeId != null
                && devices.stream().noneMatch(d -> d.deviceId().equals(activeId))) {
            // Active device is no longer online; preserve track/queue/position but clear active owner
            session = withUpdatedActiveDevice(session, null, false, now);
            saveSession(userId, session);
        }
        return new ConnectStateResponse(session, devices, now);
    }

    public ConnectDevicesMessage getDevicesMessage(UUID userId) {
        long now = Instant.now().toEpochMilli();
        ConnectSessionStateDto session = loadSession(userId);
        List<ConnectDeviceDto> devices = listOnlineDevices(userId, session.activeDeviceId());
        return new ConnectDevicesMessage(userId, session.activeDeviceId(), devices, now);
    }

    public ConnectSessionStateDto getSessionState(UUID userId) {
        return loadSession(userId);
    }

    public ConnectDevicesMessage registerDevice(UUID userId, String stompSessionId, RegisterDeviceRequest req) {
        if (req == null || req.deviceId() == null || req.deviceId().isBlank()) {
            return getDevicesMessage(userId);
        }

        String deviceId = req.deviceId().trim();
        String name = (req.name() != null && !req.name().isBlank()) ? req.name().trim() : "Sonus";
        ConnectDeviceType type = req.type() != null ? req.type() : ConnectDeviceType.DESKTOP;
        String platform = (req.platform() != null && !req.platform().isBlank())
                ? req.platform().trim()
                : "unknown";
        long now = Instant.now().toEpochMilli();

        Object lock = userLock(userId);
        ConnectDevicesMessage devicesMsg;
        ConnectSessionStateDto session;
        synchronized (lock) {
            StoredDevice stored = new StoredDevice(deviceId, name, type, platform, now);
            writeDevice(userId, stored);
            watchedUsers.add(userId);

            if (stompSessionId != null && !stompSessionId.isBlank()) {
                stompSessionIndex.put(stompSessionId, new SessionDeviceRef(userId, deviceId));
            }

            session = loadSession(userId);
            List<ConnectDeviceDto> devices = listOnlineDevices(userId, session.activeDeviceId());
            devicesMsg = new ConnectDevicesMessage(userId, session.activeDeviceId(), devices, now);
        }

        broadcastDevices(userId, devicesMsg);
        broadcastState(userId, session);
        log.info(
                "Registered Sonus Connect 2.0 device {} ({}, {}) for user {} (online={})",
                deviceId,
                type,
                name,
                userId,
                devicesMsg.devices().size()
        );
        return devicesMsg;
    }

    public void heartbeat(UUID userId, String deviceId) {
        if (deviceId == null || deviceId.isBlank()) {
            return;
        }
        String trimmedId = deviceId.trim();
        String key = deviceKey(userId, trimmedId);
        String raw = redisTemplate.opsForValue().get(key);
        if (raw == null) {
            return;
        }
        StoredDevice existing = deserialize(raw, StoredDevice.class);
        if (existing == null) {
            return;
        }
        StoredDevice refreshed = new StoredDevice(
                existing.deviceId(),
                existing.name(),
                existing.type(),
                existing.platform(),
                Instant.now().toEpochMilli()
        );
        writeDevice(userId, refreshed);
        watchedUsers.add(userId);
    }

    public ConnectSessionStateDto handleStateUpdate(UUID userId, StateUpdateRequest req) {
        if (req == null || req.deviceId() == null || req.deviceId().isBlank()) {
            return loadSession(userId);
        }
        String deviceId = req.deviceId().trim();
        long now = Instant.now().toEpochMilli();

        Object lock = userLock(userId);
        ConnectSessionStateDto updated;
        ConnectDevicesMessage devicesMsg = null;
        synchronized (lock) {
            heartbeat(userId, deviceId);
            ConnectSessionStateDto current = loadSession(userId);

            boolean isPlaying = req.isPlaying() != null ? req.isPlaying() : current.isPlaying();
            String currentActive = current.activeDeviceId();

            // Ignore passive updates from non-active devices unless they are starting playback
            // or no device is currently active.
            if (currentActive != null && !currentActive.equals(deviceId) && !isPlaying) {
                return current;
            }

            boolean activeChanged = !deviceId.equals(currentActive);
            List<Map<String, Object>> nextQueue = req.queue() != null
                    ? trimQueueWindow(req.queue(), req.currentIndex() != null ? req.currentIndex() : 0)
                    : current.queue();
            int nextIndex = req.currentIndex() != null
                    ? clampIndex(req.currentIndex(), nextQueue.size())
                    : clampIndex(current.currentIndex(), nextQueue.size());
            Map<String, Object> nextTrack = req.currentTrack() != null
                    ? req.currentTrack()
                    : (nextIndex >= 0 && nextIndex < nextQueue.size() ? nextQueue.get(nextIndex) : current.currentTrack());
            String nextTrackId = req.currentTrackId() != null
                    ? req.currentTrackId()
                    : extractTrackId(nextTrack, current.currentTrackId());
            long nextPositionMs = req.positionMs() != null ? Math.max(0L, req.positionMs()) : current.positionMs();
            long nextDurationMs = req.durationMs() != null ? Math.max(0L, req.durationMs()) : current.durationMs();
            double nextVolume = req.volume() != null
                    ? Math.max(0.0, Math.min(1.0, req.volume()))
                    : current.volume();
            String nextRepeat = req.repeatMode() != null ? req.repeatMode() : current.repeatMode();
            boolean nextShuffle = req.shuffle() != null ? req.shuffle() : current.shuffle();
            boolean nextAutoplay = req.autoplayEnabled() != null ? req.autoplayEnabled() : current.autoplayEnabled();

            String nextActiveId = isPlaying
                    ? deviceId
                    : (currentActive == null ? deviceId : currentActive);

            updated = new ConnectSessionStateDto(
                    userId,
                    nextActiveId,
                    nextQueue,
                    nextIndex,
                    nextTrackId,
                    nextTrack,
                    nextPositionMs,
                    nextDurationMs,
                    isPlaying,
                    nextVolume,
                    nextRepeat,
                    nextShuffle,
                    nextAutoplay,
                    now
            );
            saveSession(userId, updated);

            if (activeChanged && nextActiveId != null) {
                List<ConnectDeviceDto> devices = listOnlineDevices(userId, nextActiveId);
                devicesMsg = new ConnectDevicesMessage(userId, nextActiveId, devices, now);
            }
        }

        broadcastState(userId, updated);
        if (devicesMsg != null) {
            broadcastDevices(userId, devicesMsg);
        }
        return updated;
    }

    public void handleCommand(UUID userId, ConnectCommandMessage incoming) {
        if (incoming == null || incoming.action() == null || incoming.action().isBlank()) {
            return;
        }
        long now = Instant.now().toEpochMilli();
        String rawAction = incoming.action().trim().toUpperCase();
        String action = normalizeCommandAction(rawAction);
        String fromDeviceId = trimOrNull(incoming.fromDeviceId());
        Map<String, Object> payload = incoming.payload() != null ? incoming.payload() : Map.of();
        String requestedTargetId = trimOrNull(incoming.targetDeviceId());
        if (requestedTargetId == null && payload.get("targetDeviceId") instanceof String s) {
            requestedTargetId = trimOrNull(s);
        }

        if ("TRANSFER_PLAYBACK".equals(action)) {
            handleTransferPlayback(userId, fromDeviceId, requestedTargetId, payload, now);
            return;
        }

        Object lock = userLock(userId);
        ConnectSessionStateDto updatedState = null;
        ConnectCommandMessage commandToSend;

        synchronized (lock) {
            ConnectSessionStateDto current = loadSession(userId);
            String targetDeviceId = requestedTargetId != null ? requestedTargetId : current.activeDeviceId();
            if (targetDeviceId == null) {
                log.debug("Ignoring command {} for user {} — no activeDeviceId", action, userId);
                return;
            }

            long effectivePos = computeEffectivePositionMs(current, now);

            switch (action) {
                case "PLAY" -> {
                    updatedState = new ConnectSessionStateDto(
                            userId,
                            current.activeDeviceId() != null ? current.activeDeviceId() : targetDeviceId,
                            current.queue(),
                            current.currentIndex(),
                            current.currentTrackId(),
                            current.currentTrack(),
                            effectivePos,
                            current.durationMs(),
                            true,
                            current.volume(),
                            current.repeatMode(),
                            current.shuffle(),
                            current.autoplayEnabled(),
                            now
                    );
                }
                case "PAUSE" -> {
                    updatedState = new ConnectSessionStateDto(
                            userId,
                            current.activeDeviceId() != null ? current.activeDeviceId() : targetDeviceId,
                            current.queue(),
                            current.currentIndex(),
                            current.currentTrackId(),
                            current.currentTrack(),
                            effectivePos,
                            current.durationMs(),
                            false,
                            current.volume(),
                            current.repeatMode(),
                            current.shuffle(),
                            current.autoplayEnabled(),
                            now
                    );
                }
                case "SEEK" -> {
                    long seekPos = readLong(payload.get("positionMs"), effectivePos);
                    updatedState = new ConnectSessionStateDto(
                            userId,
                            current.activeDeviceId() != null ? current.activeDeviceId() : targetDeviceId,
                            current.queue(),
                            current.currentIndex(),
                            current.currentTrackId(),
                            current.currentTrack(),
                            Math.max(0L, seekPos),
                            current.durationMs(),
                            current.isPlaying(),
                            current.volume(),
                            current.repeatMode(),
                            current.shuffle(),
                            current.autoplayEnabled(),
                            now
                    );
                }
                case "SET_VOLUME" -> {
                    double vol = Math.max(0.0, Math.min(1.0, readDouble(payload.get("volume"), current.volume())));
                    updatedState = new ConnectSessionStateDto(
                            userId,
                            current.activeDeviceId() != null ? current.activeDeviceId() : targetDeviceId,
                            current.queue(),
                            current.currentIndex(),
                            current.currentTrackId(),
                            current.currentTrack(),
                            effectivePos,
                            current.durationMs(),
                            current.isPlaying(),
                            vol,
                            current.repeatMode(),
                            current.shuffle(),
                            current.autoplayEnabled(),
                            now
                    );
                }
                case "SET_QUEUE" -> {
                    List<Map<String, Object>> rawQueue = readTrackList(payload.get("queue"));
                    int rawIdx = (int) readLong(payload.get("currentIndex"), 0L);
                    List<Map<String, Object>> trimmedQueue = rawQueue != null
                            ? trimQueueWindow(rawQueue, rawIdx)
                            : current.queue();
                    int safeIdx = clampIndex(rawIdx, trimmedQueue.size());
                    Map<String, Object> trackObj = readTrackMap(payload.get("currentTrack"));
                    if (trackObj == null && safeIdx >= 0 && safeIdx < trimmedQueue.size()) {
                        trackObj = trimmedQueue.get(safeIdx);
                    }
                    String trackId = extractTrackId(trackObj, readString(payload.get("currentTrackId")));
                    long posMs = Math.max(0L, readLong(payload.get("positionMs"), 0L));
                    long durMs = readLong(payload.get("durationMs"), extractDurationMs(trackObj, current.durationMs()));
                    boolean shouldPlay = payload.get("isPlaying") instanceof Boolean b ? b : true;

                    updatedState = new ConnectSessionStateDto(
                            userId,
                            current.activeDeviceId() != null ? current.activeDeviceId() : targetDeviceId,
                            trimmedQueue,
                            safeIdx,
                            trackId,
                            trackObj,
                            posMs,
                            durMs,
                            shouldPlay,
                            current.volume(),
                            current.repeatMode(),
                            current.shuffle(),
                            current.autoplayEnabled(),
                            now
                    );
                }
                default -> {
                    // NEXT / PREV: active device executes and publishes updated STATE_UPDATE
                }
            }

            if (updatedState != null) {
                saveSession(userId, updatedState);
            }

            commandToSend = new ConnectCommandMessage(
                    fromDeviceId,
                    targetDeviceId,
                    action,
                    payload,
                    now
            );
        }

        messagingTemplate.convertAndSendToUser(userId.toString(), DEST_COMMANDS, commandToSend);
        if (updatedState != null) {
            broadcastState(userId, updatedState);
        }
    }

    private void handleTransferPlayback(
            UUID userId,
            String fromDeviceId,
            String targetDeviceId,
            Map<String, Object> payload,
            long now
    ) {
        if (targetDeviceId == null || targetDeviceId.isBlank()) {
            return;
        }

        Object lock = userLock(userId);
        String previousActiveId;
        ConnectSessionStateDto nextSession;
        ConnectDevicesMessage devicesMsg;

        synchronized (lock) {
            ConnectSessionStateDto current = loadSession(userId);
            previousActiveId = current.activeDeviceId();

            // Prefer explicit state attached to transfer request (e.g., when initiating device wasn't active yet)
            // otherwise use the live Redis session with interpolated positionMs.
            List<Map<String, Object>> incomingQueue = readTrackList(payload.get("queue"));
            Map<String, Object> incomingTrack = readTrackMap(payload.get("currentTrack"));
            boolean hasIncomingTrack = incomingTrack != null || (incomingQueue != null && !incomingQueue.isEmpty());

            List<Map<String, Object>> queue;
            int currentIndex;
            Map<String, Object> currentTrack;
            String currentTrackId;
            long positionMs;
            long durationMs;
            boolean isPlaying;
            double volume;
            String repeatMode;
            boolean shuffle;
            boolean autoplayEnabled;

            if (hasIncomingTrack) {
                int rawIdx = (int) readLong(payload.get("currentIndex"), 0L);
                queue = incomingQueue != null
                        ? trimQueueWindow(incomingQueue, rawIdx)
                        : List.of(incomingTrack);
                currentIndex = clampIndex(rawIdx, queue.size());
                currentTrack = incomingTrack != null
                        ? incomingTrack
                        : (currentIndex >= 0 && currentIndex < queue.size() ? queue.get(currentIndex) : null);
                currentTrackId = extractTrackId(currentTrack, readString(payload.get("currentTrackId")));
                positionMs = Math.max(0L, readLong(payload.get("positionMs"), 0L));
                durationMs = readLong(payload.get("durationMs"), extractDurationMs(currentTrack, 0L));
                isPlaying = payload.get("isPlaying") instanceof Boolean b ? b : true;
                volume = Math.max(0.0, Math.min(1.0, readDouble(payload.get("volume"), current.volume())));
                repeatMode = readString(payload.get("repeatMode")) != null
                        ? readString(payload.get("repeatMode"))
                        : current.repeatMode();
                shuffle = payload.get("shuffle") instanceof Boolean b ? b : current.shuffle();
                autoplayEnabled = payload.get("autoplayEnabled") instanceof Boolean b ? b : current.autoplayEnabled();
            } else {
                queue = current.queue();
                currentIndex = current.currentIndex();
                currentTrack = current.currentTrack();
                currentTrackId = current.currentTrackId();
                positionMs = computeEffectivePositionMs(current, now);
                durationMs = current.durationMs();
                isPlaying = payload.get("isPlaying") instanceof Boolean b
                        ? b
                        : (current.isPlaying() || currentTrack != null);
                volume = current.volume();
                repeatMode = current.repeatMode();
                shuffle = current.shuffle();
                autoplayEnabled = current.autoplayEnabled();
            }

            nextSession = new ConnectSessionStateDto(
                    userId,
                    targetDeviceId,
                    queue,
                    currentIndex,
                    currentTrackId,
                    currentTrack,
                    positionMs,
                    durationMs,
                    isPlaying,
                    volume,
                    repeatMode,
                    shuffle,
                    autoplayEnabled,
                    now
            );
            saveSession(userId, nextSession);
            List<ConnectDeviceDto> devices = listOnlineDevices(userId, targetDeviceId);
            devicesMsg = new ConnectDevicesMessage(userId, targetDeviceId, devices, now);
        }

        // 1. Immediately pause previous active device to guarantee zero dual playback
        if (previousActiveId != null && !previousActiveId.equals(targetDeviceId)) {
            ConnectCommandMessage pauseLocal = new ConnectCommandMessage(
                    fromDeviceId,
                    previousActiveId,
                    "PAUSE_LOCAL",
                    Map.of("newActiveDeviceId", targetDeviceId, "reason", "TRANSFER_PLAYBACK"),
                    now
            );
            messagingTemplate.convertAndSendToUser(userId.toString(), DEST_COMMANDS, pauseLocal);
        }

        // 2. Send LOAD_STATE with exact positionMs & queue to the new active device
        Map<String, Object> loadPayload = new LinkedHashMap<>();
        loadPayload.put("activeDeviceId", targetDeviceId);
        loadPayload.put("queue", nextSession.queue());
        loadPayload.put("currentIndex", nextSession.currentIndex());
        loadPayload.put("currentTrackId", nextSession.currentTrackId());
        loadPayload.put("currentTrack", nextSession.currentTrack());
        loadPayload.put("positionMs", nextSession.positionMs());
        loadPayload.put("durationMs", nextSession.durationMs());
        loadPayload.put("isPlaying", nextSession.isPlaying());
        loadPayload.put("volume", nextSession.volume());
        loadPayload.put("repeatMode", nextSession.repeatMode());
        loadPayload.put("shuffle", nextSession.shuffle());
        loadPayload.put("autoplayEnabled", nextSession.autoplayEnabled());
        loadPayload.put("updatedAt", now);

        ConnectCommandMessage loadState = new ConnectCommandMessage(
                fromDeviceId,
                targetDeviceId,
                "LOAD_STATE",
                loadPayload,
                now
        );
        messagingTemplate.convertAndSendToUser(userId.toString(), DEST_COMMANDS, loadState);

        // 3. Broadcast updated session state & online devices to all user devices
        broadcastState(userId, nextSession);
        broadcastDevices(userId, devicesMsg);
        log.info(
                "Transferred Sonus Connect 2.0 playback for user {}: {} -> {} (pos={}ms, playing={})",
                userId,
                previousActiveId,
                targetDeviceId,
                nextSession.positionMs(),
                nextSession.isPlaying()
        );
    }

    @EventListener
    public void handleSessionDisconnect(SessionDisconnectEvent event) {
        String stompSessionId = event.getSessionId();
        if (stompSessionId == null) {
            return;
        }
        SessionDeviceRef ref = stompSessionIndex.remove(stompSessionId);
        if (ref == null) {
            return;
        }

        // Only remove the device if no newer STOMP session has replaced it (e.g. rapid reconnect)
        boolean stillOwnedByOtherSession = stompSessionIndex.values().stream()
                .anyMatch(other -> other.userId().equals(ref.userId()) && other.deviceId().equals(ref.deviceId()));
        if (stillOwnedByOtherSession) {
            return;
        }

        long now = Instant.now().toEpochMilli();
        Object lock = userLock(ref.userId());
        ConnectDevicesMessage devicesMsg;
        ConnectSessionStateDto updatedSession = null;

        synchronized (lock) {
            deleteDevice(ref.userId(), ref.deviceId());
            ConnectSessionStateDto current = loadSession(ref.userId());
            String activeId = current.activeDeviceId();
            if (ref.deviceId().equals(activeId)) {
                updatedSession = withUpdatedActiveDevice(current, null, false, now);
                saveSession(ref.userId(), updatedSession);
                activeId = null;
            }
            List<ConnectDeviceDto> devices = listOnlineDevices(ref.userId(), activeId);
            devicesMsg = new ConnectDevicesMessage(ref.userId(), activeId, devices, now);
            if (devices.isEmpty()) {
                watchedUsers.remove(ref.userId());
            }
        }

        broadcastDevices(ref.userId(), devicesMsg);
        if (updatedSession != null) {
            broadcastState(ref.userId(), updatedSession);
        }
        log.info("Disconnected Sonus Connect 2.0 device {} for user {}", ref.deviceId(), ref.userId());
    }

    /**
     * Periodically checks watched users for Redis TTL-expired devices (abrupt offline/battery death)
     * and broadcasts updated device/session lists to remaining connected devices.
     */
    @Scheduled(fixedDelay = 15_000L)
    public void sweepExpiredDevices() {
        long now = Instant.now().toEpochMilli();
        for (UUID userId : List.copyOf(watchedUsers)) {
            Object lock = userLock(userId);
            ConnectDevicesMessage devicesMsg = null;
            ConnectSessionStateDto updatedSession = null;

            synchronized (lock) {
                String indexKey = deviceIndexKey(userId);
                Set<String> indexedIds = redisTemplate.opsForSet().members(indexKey);
                if (indexedIds == null || indexedIds.isEmpty()) {
                    watchedUsers.remove(userId);
                    continue;
                }

                List<String> expiredIds = new ArrayList<>();
                for (String devId : indexedIds) {
                    Boolean exists = redisTemplate.hasKey(deviceKey(userId, devId));
                    if (!Boolean.TRUE.equals(exists)) {
                        expiredIds.add(devId);
                    }
                }

                if (expiredIds.isEmpty()) {
                    continue;
                }

                redisTemplate.opsForSet().remove(indexKey, expiredIds.toArray());
                ConnectSessionStateDto current = loadSession(userId);
                String activeId = current.activeDeviceId();
                if (activeId != null && expiredIds.contains(activeId)) {
                    updatedSession = withUpdatedActiveDevice(current, null, false, now);
                    saveSession(userId, updatedSession);
                    activeId = null;
                }
                List<ConnectDeviceDto> online = listOnlineDevices(userId, activeId);
                devicesMsg = new ConnectDevicesMessage(userId, activeId, online, now);
                if (online.isEmpty()) {
                    watchedUsers.remove(userId);
                }
            }

            if (devicesMsg != null) {
                broadcastDevices(userId, devicesMsg);
            }
            if (updatedSession != null) {
                broadcastState(userId, updatedSession);
            }
        }
    }

    // -------------------------------------------------------------------------
    // Redis Storage Helpers
    // -------------------------------------------------------------------------

    static String sessionKey(UUID userId) {
        return "sonus:session:" + userId;
    }

    static String deviceKey(UUID userId, String deviceId) {
        return "sonus:devices:" + userId + ":" + deviceId;
    }

    static String deviceIndexKey(UUID userId) {
        return "sonus:devices:index:" + userId;
    }

    private ConnectSessionStateDto loadSession(UUID userId) {
        String raw = redisTemplate.opsForValue().get(sessionKey(userId));
        if (raw == null || raw.isBlank()) {
            return ConnectSessionStateDto.empty(userId);
        }
        ConnectSessionStateDto parsed = deserialize(raw, ConnectSessionStateDto.class);
        return parsed != null ? parsed : ConnectSessionStateDto.empty(userId);
    }

    private void saveSession(UUID userId, ConnectSessionStateDto state) {
        String json = serialize(state);
        if (json != null) {
            redisTemplate.opsForValue().set(sessionKey(userId), json, SESSION_TTL);
        }
    }

    private void writeDevice(UUID userId, StoredDevice device) {
        String json = serialize(device);
        if (json != null) {
            redisTemplate.opsForValue().set(deviceKey(userId, device.deviceId()), json, DEVICE_TTL);
            redisTemplate.opsForSet().add(deviceIndexKey(userId), device.deviceId());
        }
    }

    private void deleteDevice(UUID userId, String deviceId) {
        redisTemplate.delete(deviceKey(userId, deviceId));
        redisTemplate.opsForSet().remove(deviceIndexKey(userId), deviceId);
    }

    private List<ConnectDeviceDto> listOnlineDevices(UUID userId, String activeDeviceId) {
        String indexKey = deviceIndexKey(userId);
        Set<String> ids = redisTemplate.opsForSet().members(indexKey);
        if (ids == null || ids.isEmpty()) {
            return List.of();
        }

        List<String> idList = new ArrayList<>(ids);
        List<String> keys = idList.stream().map(id -> deviceKey(userId, id)).toList();
        List<String> values = redisTemplate.opsForValue().multiGet(keys);

        List<ConnectDeviceDto> online = new ArrayList<>();
        List<String> expiredIds = new ArrayList<>();

        for (int i = 0; i < idList.size(); i++) {
            String id = idList.get(i);
            String raw = (values != null && i < values.size()) ? values.get(i) : null;
            if (raw == null || raw.isBlank()) {
                expiredIds.add(id);
                continue;
            }
            StoredDevice stored = deserialize(raw, StoredDevice.class);
            if (stored == null) {
                expiredIds.add(id);
                continue;
            }
            online.add(new ConnectDeviceDto(
                    stored.deviceId(),
                    stored.name(),
                    stored.type(),
                    stored.platform(),
                    stored.deviceId().equals(activeDeviceId),
                    stored.lastSeenAt()
            ));
        }

        if (!expiredIds.isEmpty()) {
            redisTemplate.opsForSet().remove(indexKey, expiredIds.toArray());
        }

        online.sort(Comparator.comparing(ConnectDeviceDto::name, String.CASE_INSENSITIVE_ORDER));
        return online;
    }

    private void broadcastDevices(UUID userId, ConnectDevicesMessage msg) {
        messagingTemplate.convertAndSendToUser(userId.toString(), DEST_DEVICES, msg);
    }

    private void broadcastState(UUID userId, ConnectSessionStateDto state) {
        messagingTemplate.convertAndSendToUser(userId.toString(), DEST_STATE, state);
    }

    private Object userLock(UUID userId) {
        return userLocks.computeIfAbsent(userId, ignored -> new Object());
    }

    private String serialize(Object obj) {
        try {
            return objectMapper.writeValueAsString(obj);
        } catch (JsonProcessingException ex) {
            log.error("Failed to serialize Connect payload to JSON: {}", ex.getMessage());
            return null;
        }
    }

    private <T> T deserialize(String json, Class<T> type) {
        try {
            return objectMapper.readValue(json, type);
        } catch (JsonProcessingException ex) {
            log.warn("Failed to deserialize Connect JSON as {}: {}", type.getSimpleName(), ex.getMessage());
            return null;
        }
    }

    // -------------------------------------------------------------------------
    // Utility Helpers
    // -------------------------------------------------------------------------

    static long computeEffectivePositionMs(ConnectSessionStateDto state, long nowMs) {
        if (state == null) {
            return 0L;
        }
        long base = Math.max(0L, state.positionMs());
        if (!state.isPlaying() || state.updatedAt() <= 0L) {
            return base;
        }
        long elapsed = Math.max(0L, nowMs - state.updatedAt());
        long extrapolated = base + elapsed;
        if (state.durationMs() > 0L) {
            return Math.min(state.durationMs(), extrapolated);
        }
        return extrapolated;
    }

    private static ConnectSessionStateDto withUpdatedActiveDevice(
            ConnectSessionStateDto current,
            String nextActiveDeviceId,
            boolean isPlaying,
            long now
    ) {
        return new ConnectSessionStateDto(
                current.userId(),
                nextActiveDeviceId,
                current.queue(),
                current.currentIndex(),
                current.currentTrackId(),
                current.currentTrack(),
                computeEffectivePositionMs(current, now),
                current.durationMs(),
                isPlaying,
                current.volume(),
                current.repeatMode(),
                current.shuffle(),
                current.autoplayEnabled(),
                now
        );
    }

    private static String normalizeCommandAction(String action) {
        return switch (action) {
            case "RESUME" -> "PLAY";
            case "SYNC_QUEUE", "PLAY_TRACK" -> "SET_QUEUE";
            default -> action;
        };
    }

    private static List<Map<String, Object>> trimQueueWindow(List<Map<String, Object>> queue, int currentIndex) {
        if (queue == null || queue.isEmpty()) {
            return List.of();
        }
        if (queue.size() <= MAX_SYNCED_QUEUE_SIZE) {
            return List.copyOf(queue);
        }
        int safeIdx = clampIndex(currentIndex, queue.size());
        int start = Math.max(0, safeIdx - 20);
        int end = Math.min(queue.size(), start + MAX_SYNCED_QUEUE_SIZE);
        start = Math.max(0, end - MAX_SYNCED_QUEUE_SIZE);
        return List.copyOf(queue.subList(start, end));
    }

    private static int clampIndex(int idx, int size) {
        if (size <= 0) {
            return 0;
        }
        return Math.max(0, Math.min(idx, size - 1));
    }

    private static String trimOrNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String readString(Object val) {
        return val instanceof String s ? trimOrNull(s) : null;
    }

    private static long readLong(Object val, long fallback) {
        if (val instanceof Number n) {
            return n.longValue();
        }
        if (val instanceof String s) {
            try {
                return Long.parseLong(s.trim());
            } catch (NumberFormatException ignored) {
                return fallback;
            }
        }
        return fallback;
    }

    private static double readDouble(Object val, double fallback) {
        if (val instanceof Number n) {
            return n.doubleValue();
        }
        if (val instanceof String s) {
            try {
                return Double.parseDouble(s.trim());
            } catch (NumberFormatException ignored) {
                return fallback;
            }
        }
        return fallback;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> readTrackMap(Object val) {
        if (val instanceof Map<?, ?> map) {
            return (Map<String, Object>) map;
        }
        return null;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> readTrackList(Object val) {
        if (!(val instanceof List<?> list)) {
            return null;
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (Object item : list) {
            if (item instanceof Map<?, ?> map) {
                result.add((Map<String, Object>) map);
            }
        }
        return result;
    }

    private static String extractTrackId(Map<String, Object> track, String fallback) {
        if (track != null && track.get("id") instanceof String id && !id.isBlank()) {
            return id.trim();
        }
        return fallback;
    }

    private static long extractDurationMs(Map<String, Object> track, long fallback) {
        if (track != null && track.get("durationMs") != null) {
            return Math.max(0L, readLong(track.get("durationMs"), fallback));
        }
        return fallback;
    }

    private record SessionDeviceRef(UUID userId, String deviceId) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record StoredDevice(
            String deviceId,
            String name,
            ConnectDeviceType type,
            String platform,
            long lastSeenAt
    ) {
    }
}
