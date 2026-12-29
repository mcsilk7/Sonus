package com.sonus.core.connect;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import com.sonus.core.dto.connect.ConnectDeviceType;
import com.sonus.core.dto.connect.ConnectDtos.ConnectCommandMessage;
import com.sonus.core.dto.connect.ConnectDtos.RegisterDeviceRequest;
import com.sonus.core.dto.connect.ConnectDtos.SessionDevicesSnapshot;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.messaging.simp.SimpMessagingTemplate;

class ConnectSessionRegistryTest {

    @Test
    void registerDevicesAndTransferPlaybackAutomaticallyPausesPreviousDevice() {
        SimpMessagingTemplate messagingTemplate = mock(SimpMessagingTemplate.class);
        ConnectSessionRegistry registry = new ConnectSessionRegistry(messagingTemplate);
        UUID userId = UUID.randomUUID();

        registry.registerDevice(userId, "sess-desktop", new RegisterDeviceRequest(
                "desktop-1",
                "PC Szymona",
                ConnectDeviceType.SONUS_DESKTOP,
                "linux",
                List.of("audio", "cast"),
                List.of()
        ));
        SessionDevicesSnapshot snapshot = registry.registerDevice(userId, "sess-mobile", new RegisterDeviceRequest(
                "mobile-1",
                "Android",
                ConnectDeviceType.SONUS_MOBILE,
                "android",
                List.of("audio"),
                List.of("desktop-1")
        ));

        assertThat(snapshot.devices()).hasSize(2);
        assertThat(snapshot.trustedDeviceIds()).contains("desktop-1");

        // Start playback on desktop-1
        registry.routeCommand(userId, new ConnectCommandMessage(
                "mobile-1",
                "desktop-1",
                "PLAY_TRACK",
                Map.of("trackId", UUID.randomUUID().toString(), "positionMs", 12000),
                null
        ));
        assertThat(registry.getSnapshot(userId).activeDeviceId()).isEqualTo("desktop-1");

        // Transfer playback to mobile-1 -> must auto-send PAUSE to desktop-1
        registry.routeCommand(userId, new ConnectCommandMessage(
                "desktop-1",
                "mobile-1",
                "TRANSFER_PLAYBACK",
                Map.of("positionMs", 45000),
                null
        ));

        assertThat(registry.getSnapshot(userId).activeDeviceId()).isEqualTo("mobile-1");

        ArgumentCaptor<ConnectCommandMessage> cmdCaptor = ArgumentCaptor.forClass(ConnectCommandMessage.class);
        verify(messagingTemplate, atLeastOnce()).convertAndSendToUser(
                eq(userId.toString()),
                eq(ConnectSessionRegistry.DEST_COMMANDS),
                cmdCaptor.capture()
        );

        boolean pausedDesktop = cmdCaptor.getAllValues().stream()
                .anyMatch(c -> "PAUSE".equals(c.action()) && "desktop-1".equals(c.targetDeviceId()));
        assertThat(pausedDesktop).isTrue();
    }
}
