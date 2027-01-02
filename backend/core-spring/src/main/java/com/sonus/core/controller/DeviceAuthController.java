package com.sonus.core.controller;

import com.sonus.core.dto.auth.DeviceAuthDtos.DeviceApproveRequest;
import com.sonus.core.dto.auth.DeviceAuthDtos.DeviceApproveResponse;
import com.sonus.core.dto.auth.DeviceAuthDtos.DeviceCodeResponse;
import com.sonus.core.dto.auth.DeviceAuthDtos.DeviceExpiredResponse;
import com.sonus.core.dto.auth.DeviceAuthDtos.DeviceTokenRequest;
import com.sonus.core.security.DeviceAuthRateLimiter;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.DeviceAuthService;
import com.sonus.core.service.DeviceAuthService.PollTokenOutcome;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;

@RestController
@RequestMapping("/api/v1/auth/device")
public class DeviceAuthController {

    private final DeviceAuthService deviceAuthService;
    private final DeviceAuthRateLimiter rateLimiter;

    public DeviceAuthController(
            DeviceAuthService deviceAuthService,
            DeviceAuthRateLimiter rateLimiter
    ) {
        this.deviceAuthService = deviceAuthService;
        this.rateLimiter = rateLimiter;
    }

    @PostMapping("/code")
    public ResponseEntity<DeviceCodeResponse> requestDeviceCode(HttpServletRequest request) {
        rateLimiter.checkDeviceCodeLimit(request);
        String baseContextUrl = ServletUriComponentsBuilder.fromCurrentContextPath()
                .build()
                .toUriString();
        return ResponseEntity.ok(deviceAuthService.generateDeviceCode(baseContextUrl));
    }

    @PostMapping("/approve")
    public ResponseEntity<DeviceApproveResponse> approveDeviceCode(
            @AuthenticationPrincipal SonusUserDetails principal,
            @Valid @RequestBody DeviceApproveRequest request
    ) {
        return ResponseEntity.ok(
                deviceAuthService.approveDeviceCode(principal.getUserId(), request.userCode())
        );
    }

    @PostMapping("/token")
    public ResponseEntity<?> pollDeviceToken(
            HttpServletRequest httpRequest,
            @Valid @RequestBody DeviceTokenRequest request
    ) {
        rateLimiter.checkDeviceTokenLimit(httpRequest);
        PollTokenOutcome outcome = deviceAuthService.pollDeviceToken(request.deviceCode());

        return switch (outcome.type()) {
            case APPROVED -> ResponseEntity.ok(outcome.authResponse());
            case PENDING -> ResponseEntity.status(HttpStatus.ACCEPTED).body(outcome.pendingResponse());
            case EXPIRED -> ResponseEntity.status(HttpStatus.GONE).body(
                    new DeviceExpiredResponse(
                            "expired_token",
                            "Kod urządzenia wygasł lub został już użyty. Wygeneruj nowy kod."
                    )
            );
        };
    }
}
