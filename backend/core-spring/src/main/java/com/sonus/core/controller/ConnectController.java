package com.sonus.core.controller;

import com.sonus.core.connect.ConnectSessionService;
import com.sonus.core.connect.StompUserPrincipal;
import com.sonus.core.dto.connect.ConnectDtos.ConnectCommandMessage;
import com.sonus.core.dto.connect.ConnectDtos.ConnectDevicesMessage;
import com.sonus.core.dto.connect.ConnectDtos.ConnectSessionStateDto;
import com.sonus.core.dto.connect.ConnectDtos.ConnectStateResponse;
import com.sonus.core.dto.connect.ConnectDtos.HeartbeatRequest;
import com.sonus.core.dto.connect.ConnectDtos.RegisterDeviceRequest;
import com.sonus.core.dto.connect.ConnectDtos.StateUpdateRequest;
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
import org.springframework.web.bind.annotation.ResponseBody;

@Controller
public class ConnectController {

    private final ConnectSessionService connectSessionService;

    public ConnectController(ConnectSessionService connectSessionService) {
        this.connectSessionService = connectSessionService;
    }

    @SubscribeMapping("/queue/connect/devices")
    public ConnectDevicesMessage onSubscribeDevices(Principal principal) {
        UUID userId = resolveUserId(principal);
        if (userId == null) {
            return null;
        }
        return connectSessionService.getDevicesMessage(userId);
    }

    @SubscribeMapping("/queue/connect/state")
    public ConnectSessionStateDto onSubscribeState(Principal principal) {
        UUID userId = resolveUserId(principal);
        if (userId == null) {
            return null;
        }
        return connectSessionService.getSessionState(userId);
    }

    @MessageMapping("/connect/register")
    public void registerDevice(
            Principal principal,
            @Header("simpSessionId") String stompSessionId,
            @Payload RegisterDeviceRequest request
    ) {
        UUID userId = resolveUserId(principal);
        if (userId != null) {
            connectSessionService.registerDevice(userId, stompSessionId, request);
        }
    }

    @MessageMapping("/connect/heartbeat")
    public void heartbeat(
            Principal principal,
            @Payload HeartbeatRequest request
    ) {
        UUID userId = resolveUserId(principal);
        if (userId != null && request != null) {
            connectSessionService.heartbeat(userId, request.deviceId());
        }
    }

    @MessageMapping("/connect/command")
    public void sendCommand(
            Principal principal,
            @Payload ConnectCommandMessage command
    ) {
        UUID userId = resolveUserId(principal);
        if (userId != null) {
            connectSessionService.handleCommand(userId, command);
        }
    }

    @MessageMapping("/connect/state")
    public void updateState(
            Principal principal,
            @Payload StateUpdateRequest state
    ) {
        UUID userId = resolveUserId(principal);
        if (userId != null) {
            connectSessionService.handleStateUpdate(userId, state);
        }
    }

    /**
     * Initial REST snapshot for clients on startup (current Redis session + online devices).
     */
    @GetMapping("/api/v1/connect/state")
    @ResponseBody
    public ResponseEntity<ConnectStateResponse> getConnectState(
            @AuthenticationPrincipal SonusUserDetails principal
    ) {
        return ResponseEntity.ok(connectSessionService.getStateResponse(principal.getUserId()));
    }

    @GetMapping("/api/v1/connect/devices")
    @ResponseBody
    public ResponseEntity<ConnectDevicesMessage> getConnectDevices(
            @AuthenticationPrincipal SonusUserDetails principal
    ) {
        return ResponseEntity.ok(connectSessionService.getDevicesMessage(principal.getUserId()));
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
