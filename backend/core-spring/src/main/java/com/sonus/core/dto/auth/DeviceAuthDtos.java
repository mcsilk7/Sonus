package com.sonus.core.dto.auth;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public final class DeviceAuthDtos {

    private DeviceAuthDtos() {
    }

    public record DeviceCodeResponse(
            String deviceCode,
            String userCode,
            String verificationUri,
            int expiresIn,
            int interval
    ) {
    }

    public record DeviceApproveRequest(
            @NotBlank(message = "userCode is required")
            @Size(min = 6, max = 16, message = "userCode must be between 6 and 16 characters")
            String userCode
    ) {
    }

    public record DeviceApproveResponse(
            String status,
            String userCode,
            long approvedAt
    ) {
    }

    public record DeviceTokenRequest(
            @NotBlank(message = "deviceCode is required")
            @Size(min = 16, max = 128, message = "Invalid deviceCode length")
            String deviceCode
    ) {
    }

    public record DevicePendingResponse(
            String status,
            int interval,
            long expiresIn
    ) {
    }

    public record DeviceExpiredResponse(
            String error,
            String message
    ) {
    }
}
