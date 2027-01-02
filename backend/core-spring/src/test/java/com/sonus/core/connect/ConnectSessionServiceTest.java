package com.sonus.core.connect;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sonus.core.dto.connect.ConnectDeviceType;
import com.sonus.core.dto.connect.ConnectDtos.ConnectCommandMessage;
import com.sonus.core.dto.connect.ConnectDtos.ConnectStateResponse;
import com.sonus.core.dto.connect.ConnectDtos.RegisterDeviceRequest;
import com.sonus.core.dto.connect.ConnectDtos.StateUpdateRequest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.core.SetOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.messaging.Message;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.support.GenericMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

class ConnectSessionServiceTest {

    private Map<String, String> kvStore;
    private Map<String, Duration> ttlStore;
    private Map<String, Set<String>> setStore;
    private SimpMessagingTemplate messagingTemplate;
    private ConnectSessionService service;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        kvStore = new ConcurrentHashMap<>();
        ttlStore = new ConcurrentHashMap<>();
        setStore = new ConcurrentHashMap<>();

        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        SetOperations<String, String> setOps = mock(SetOperations.class);
        messagingTemplate = mock(SimpMessagingTemplate.class);

        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        when(redisTemplate.opsForSet()).thenReturn(setOps);

        when(valueOps.get(anyString())).thenAnswer(inv -> kvStore.get(inv.getArgument(0)));
        doAnswer(inv -> {
            String key = inv.getArgument(0);
            String val = inv.getArgument(1);
            Duration ttl = inv.getArgument(2);
            kvStore.put(key, val);
            ttlStore.put(key, ttl);
            return null;
        }).when(valueOps).set(anyString(), anyString(), any(Duration.class));

        when(valueOps.multiGet(anyCollection())).thenAnswer(inv -> {
            List<String> out = new ArrayList<>();
            for (Object key : (Iterable<?>) inv.getArgument(0)) {
                out.add(kvStore.get(String.valueOf(key)));
            }
            return out;
        });

        when(redisTemplate.delete(anyString())).thenAnswer(inv -> kvStore.remove(inv.getArgument(0)) != null);
        when(redisTemplate.hasKey(anyString())).thenAnswer(inv -> kvStore.containsKey(inv.getArgument(0)));

        when(setOps.add(anyString(), any(String[].class))).thenAnswer(inv -> {
            String key = inv.getArgument(0);
            String[] values = inv.getArgument(1);
            Set<String> set = setStore.computeIfAbsent(key, ignored -> new HashSet<>());
            long added = 0;
            for (String v : values) {
                if (set.add(v)) {
                    added++;
                }
            }
            return added;
        });

        when(setOps.members(anyString())).thenAnswer(inv -> {
            Set<String> set = setStore.get(inv.getArgument(0));
            return set != null ? new HashSet<>(set) : Set.of();
        });

        when(setOps.remove(anyString(), any(Object[].class))).thenAnswer(inv -> {
            String key = inv.getArgument(0);
            Object[] values = inv.getArgument(1);
            Set<String> set = setStore.get(key);
            if (set == null) {
                return 0L;
            }
            long removed = 0;
            for (Object v : values) {
                if (set.remove(String.valueOf(v))) {
                    removed++;
                }
            }
            return removed;
        });

        service = new ConnectSessionService(redisTemplate, new ObjectMapper(), messagingTemplate);
    }

    @Test
    void registersDevicesWith30sTtlAndSupportsTvType() {
        UUID userId = UUID.randomUUID();

        service.registerDevice(
                userId,
                "stomp-desktop",
                new RegisterDeviceRequest("dev-desktop", "Arch Desktop", ConnectDeviceType.DESKTOP, "linux")
        );
        service.registerDevice(
                userId,
                "stomp-tv",
                new RegisterDeviceRequest("dev-tv", "Salon TV", ConnectDeviceType.TV, "android-tv")
        );

        assertThat(ttlStore.get(ConnectSessionService.deviceKey(userId, "dev-desktop")))
                .isEqualTo(Duration.ofSeconds(30));
        assertThat(ttlStore.get(ConnectSessionService.deviceKey(userId, "dev-tv")))
                .isEqualTo(Duration.ofSeconds(30));

        ConnectStateResponse state = service.getStateResponse(userId);
        assertThat(state.devices()).hasSize(2);
        assertThat(state.devices()).extracting("type")
                .containsExactlyInAnyOrder(ConnectDeviceType.DESKTOP, ConnectDeviceType.TV);
    }

    @Test
    void transferPlaybackPausesOldDeviceAndLoadsExactStateOnNewDevice() {
        UUID userId = UUID.randomUUID();
        service.registerDevice(
                userId,
                "stomp-1",
                new RegisterDeviceRequest("dev-desktop", "Desktop", ConnectDeviceType.DESKTOP, "linux")
        );
        service.registerDevice(
                userId,
                "stomp-2",
                new RegisterDeviceRequest("dev-mobile", "Phone", ConnectDeviceType.MOBILE, "android")
        );

        Map<String, Object> track = new HashMap<>();
        track.put("id", "track-1");
        track.put("title", "Midnight City");
        track.put("artist", "M83");
        track.put("durationMs", 243000);

        service.handleStateUpdate(
                userId,
                new StateUpdateRequest(
                        "dev-desktop",
                        List.of(track),
                        0,
                        "track-1",
                        track,
                        42_500L,
                        243_000L,
                        true,
                        0.75,
                        "OFF",
                        false,
                        true,
                        System.currentTimeMillis()
                )
        );

        service.handleCommand(
                userId,
                new ConnectCommandMessage(
                        "dev-mobile",
                        "dev-mobile",
                        "TRANSFER_PLAYBACK",
                        Map.of("targetDeviceId", "dev-mobile"),
                        System.currentTimeMillis()
                )
        );

        ArgumentCaptor<ConnectCommandMessage> cmdCaptor = ArgumentCaptor.forClass(ConnectCommandMessage.class);
        verify(messagingTemplate, atLeastOnce()).convertAndSendToUser(
                eq(userId.toString()),
                eq(ConnectSessionService.DEST_COMMANDS),
                cmdCaptor.capture()
        );

        List<ConnectCommandMessage> commands = cmdCaptor.getAllValues();
        assertThat(commands).anyMatch(c ->
                "PAUSE_LOCAL".equals(c.action()) && "dev-desktop".equals(c.targetDeviceId())
        );
        assertThat(commands).anyMatch(c ->
                "LOAD_STATE".equals(c.action())
                        && "dev-mobile".equals(c.targetDeviceId())
                        && ((Number) c.payload().get("positionMs")).longValue() >= 42_500L
        );

        ConnectStateResponse after = service.getStateResponse(userId);
        assertThat(after.session().activeDeviceId()).isEqualTo("dev-mobile");
        assertThat(after.session().currentTrackId()).isEqualTo("track-1");
    }

    @Test
    void disconnectRemovesDeviceAndClearsActivePlaybackOwner() {
        UUID userId = UUID.randomUUID();
        service.registerDevice(
                userId,
                "stomp-desktop",
                new RegisterDeviceRequest("dev-desktop", "Desktop", ConnectDeviceType.DESKTOP, "linux")
        );
        service.handleStateUpdate(
                userId,
                new StateUpdateRequest(
                        "dev-desktop",
                        List.of(),
                        0,
                        null,
                        null,
                        10_000L,
                        180_000L,
                        true,
                        0.8,
                        "OFF",
                        false,
                        true,
                        System.currentTimeMillis()
                )
        );

        Message<byte[]> msg = new GenericMessage<>(new byte[0]);
        service.handleSessionDisconnect(new SessionDisconnectEvent(this, msg, "stomp-desktop", CloseStatus.NORMAL));

        ConnectStateResponse after = service.getStateResponse(userId);
        assertThat(after.devices()).isEmpty();
        assertThat(after.session().activeDeviceId()).isNull();
        assertThat(after.session().isPlaying()).isFalse();
    }
}
