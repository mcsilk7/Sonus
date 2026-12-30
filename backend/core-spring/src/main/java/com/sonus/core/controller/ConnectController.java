package com.sonus.core.controller;

import com.sonus.core.connect.ConnectSessionRegistry;
import com.sonus.core.connect.StompUserPrincipal;
import com.sonus.core.dto.connect.ConnectDtos.ConnectCommandMessage;
import com.sonus.core.dto.connect.ConnectDtos.HeartbeatRequest;
import com.sonus.core.dto.connect.ConnectDtos.PlaybackStateUpdateMessage;
import com.sonus.core.dto.connect.ConnectDtos.RegisterDeviceRequest;
import com.sonus.core.dto.connect.ConnectDtos.SessionDevicesSnapshot;
import com.sonus.core.dto.connect.ConnectDtos.TrustDeviceRequest;
import com.sonus.core.security.SonusUserDetails;
import java.security.Principal;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.messaging.handler.annotation.Header;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.handler.annotation.Payload;
import org.springframework.messaging.simp.annotation.SubscribeMapping;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseBody;

@Controller
public class ConnectController {

    private final ConnectSessionRegistry registry;

    public ConnectController(ConnectSessionRegistry registry) {
        this.registry = registry;
    }

    @SubscribeMapping("/queue/connect/devices")
    public SessionDevicesSnapshot onSubscribeDevices(Principal principal) {
        UUID userId = resolveUserId(principal);
        if (userId == null) {
            return null;
        }
        return registry.getSnapshot(userId);
    }

    @MessageMapping("/connect/register")
    public void registerDevice(
            Principal principal,
            @Header("simpSessionId") String stompSessionId,
            @Payload RegisterDeviceRequest request
    ) {
        UUID userId = resolveUserId(principal);
        if (userId != null) {
            registry.registerDevice(userId, stompSessionId, request);
        }
    }

    @MessageMapping("/connect/heartbeat")
    public void heartbeat(
            Principal principal,
            @Payload HeartbeatRequest request
    ) {
        UUID userId = resolveUserId(principal);
        if (userId != null && request != null) {
            registry.heartbeat(userId, request.deviceId());
        }
    }

    @MessageMapping("/connect/command")
    public void sendCommand(
            Principal principal,
            @Payload ConnectCommandMessage command
    ) {
        UUID userId = resolveUserId(principal);
        if (userId != null) {
            registry.routeCommand(userId, command);
        }
    }

    @MessageMapping("/connect/state")
    public void updateState(
            Principal principal,
            @Payload PlaybackStateUpdateMessage state
    ) {
        UUID userId = resolveUserId(principal);
        if (userId != null) {
            registry.handlePlaybackState(userId, state);
        }
    }

    @MessageMapping("/connect/trust")
    public void trustDevice(
            Principal principal,
            @Payload TrustDeviceRequest request
    ) {
        UUID userId = resolveUserId(principal);
        if (userId != null && request != null) {
            registry.setDeviceTrusted(userId, request.deviceId(), request.trusted());
        }
    }

    @GetMapping("/api/v1/connect/devices")
    @ResponseBody
    public ResponseEntity<SessionDevicesSnapshot> getDevices(
            @AuthenticationPrincipal SonusUserDetails principal
    ) {
        return ResponseEntity.ok(registry.getSnapshot(principal.getUserId()));
    }

    @PostMapping("/api/v1/connect/trust")
    @ResponseBody
    public ResponseEntity<SessionDevicesSnapshot> trustDeviceRest(
            @AuthenticationPrincipal SonusUserDetails principal,
            @RequestBody TrustDeviceRequest request
    ) {
        return ResponseEntity.ok(
                registry.setDeviceTrusted(principal.getUserId(), request.deviceId(), request.trusted())
        );
    }

    private static UUID resolveUserId(Principal principal) {
        if (principal instanceof StompUserPrincipal stompPrincipal) {
            return stompPrincipal.userId();
        }
        if (principal != null && principal.getName() != null) {
            try {
                return UUID.fromString(principal.getName());
            } catch (IllegalArgumentException ignored) {
                return null;
            }
        }
        return null;
    }
}
