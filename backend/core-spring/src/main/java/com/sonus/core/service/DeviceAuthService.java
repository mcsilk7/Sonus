package com.sonus.core.service;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sonus.core.dto.auth.AuthResponse;
import com.sonus.core.dto.auth.DeviceAuthDtos.DeviceApproveResponse;
import com.sonus.core.dto.auth.DeviceAuthDtos.DeviceCodeResponse;
import com.sonus.core.dto.auth.DeviceAuthDtos.DevicePendingResponse;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.exception.ConflictException;
import com.sonus.core.exception.ResourceNotFoundException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Locale;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

/**
 * OAuth2-style Device Code Flow backed by Redis (TTL 300s) for passwordless TV sign-in (PIN + QR).
 *
 * Redis keys:
 * - {@code sonus:auth:device:{deviceCode}} -> JSON {@link DeviceSessionRecord} (TTL 300s)
 * - {@code sonus:auth:device_user:{normalizedUserCode}} -> {@code deviceCode} pointer (TTL 300s)
 */
@Service
public class DeviceAuthService {

    private static final Logger log = LoggerFactory.getLogger(DeviceAuthService.class);

    public static final int EXPIRES_IN_SECONDS = 300;
    public static final int POLL_INTERVAL_SECONDS = 3;
    private static final Duration CODE_TTL = Duration.ofSeconds(EXPIRES_IN_SECONDS);
    // Unambiguous Crockford-like uppercase alphabet (excludes 0, O, 1, I, L for 10-foot readability)
    private static final char[] USER_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789".toCharArray();

    private final StringRedisTemplate redisTemplate;
    private final ObjectMapper objectMapper;
    private final AuthService authService;
    private final SecureRandom secureRandom = new SecureRandom();

    public DeviceAuthService(
            StringRedisTemplate redisTemplate,
            ObjectMapper objectMapper,
            AuthService authService
    ) {
        this.redisTemplate = redisTemplate;
        this.objectMapper = objectMapper;
        this.authService = authService;
    }

    public DeviceCodeResponse generateDeviceCode(String baseContextUrl) {
        String deviceCode = generateOpaqueDeviceCode();
        String userCode = generateUniqueUserCode();
        String normalizedUserCode = normalizeUserCode(userCode);

        long now = Instant.now().toEpochMilli();
        long expiresAt = now + (EXPIRES_IN_SECONDS * 1000L);

        DeviceSessionRecord record = new DeviceSessionRecord(
                deviceCode,
                userCode,
                Status.PENDING,
                null,
                now,
                expiresAt
        );

        String serialized = serialize(record);
        redisTemplate.opsForValue().set(deviceKey(deviceCode), serialized, CODE_TTL);
        redisTemplate.opsForValue().set(userCodeKey(normalizedUserCode), deviceCode, CODE_TTL);

        String cleanBase = (baseContextUrl != null && !baseContextUrl.isBlank())
                ? baseContextUrl.replaceAll("/+$", "")
                : "";
        String verificationUri = cleanBase + "/tv/activate?code=" + userCode;

        log.info("Generated TV device code {} (expires in {}s)", userCode, EXPIRES_IN_SECONDS);
        return new DeviceCodeResponse(
                deviceCode,
                userCode,
                verificationUri,
                EXPIRES_IN_SECONDS,
                POLL_INTERVAL_SECONDS
        );
    }

    public DeviceApproveResponse approveDeviceCode(UUID userId, String rawUserCode) {
        String normalized = normalizeUserCode(rawUserCode);
        if (normalized.length() != 6) {
            throw new BadRequestException("Kod parowania musi składać się z 6 znaków (np. K7M-9P2)");
        }

        String uKey = userCodeKey(normalized);
        String deviceCode = redisTemplate.opsForValue().get(uKey);
        if (deviceCode == null || deviceCode.isBlank()) {
            throw new ResourceNotFoundException("Kod parowania jest nieprawidłowy lub wygasł");
        }

        String dKey = deviceKey(deviceCode);
        String rawSession = redisTemplate.opsForValue().get(dKey);
        DeviceSessionRecord existing = deserialize(rawSession);
        if (existing == null) {
            redisTemplate.delete(uKey);
            throw new ResourceNotFoundException("Kod parowania jest nieprawidłowy lub wygasł");
        }

        long now = Instant.now().toEpochMilli();
        if (existing.expiresAt() <= now) {
            redisTemplate.delete(dKey);
            redisTemplate.delete(uKey);
            throw new ResourceNotFoundException("Kod parowania wygasł — wygeneruj nowy kod na telewizorze");
        }

        if (existing.status() == Status.APPROVED) {
            throw new ConflictException("Ten kod parowania został już zatwierdzony");
        }

        long remainingMs = Math.max(5_000L, existing.expiresAt() - now);
        DeviceSessionRecord approved = new DeviceSessionRecord(
                existing.deviceCode(),
                existing.userCode(),
                Status.APPROVED,
                userId,
                existing.createdAt(),
                existing.expiresAt()
        );
        redisTemplate.opsForValue().set(dKey, serialize(approved), Duration.ofMillis(remainingMs));
        // Consume the PIN lookup key immediately so the same PIN cannot be approved twice
        redisTemplate.delete(uKey);

        log.info("Approved TV device code {} for user {}", existing.userCode(), userId);
        return new DeviceApproveResponse("APPROVED", existing.userCode(), now);
    }

    public PollTokenOutcome pollDeviceToken(String rawDeviceCode) {
        String deviceCode = rawDeviceCode != null ? rawDeviceCode.trim() : "";
        if (deviceCode.isEmpty()) {
            return PollTokenOutcome.expired();
        }

        String dKey = deviceKey(deviceCode);
        String rawSession = redisTemplate.opsForValue().get(dKey);
        DeviceSessionRecord record = deserialize(rawSession);
        if (record == null) {
            return PollTokenOutcome.expired();
        }

        long now = Instant.now().toEpochMilli();
        if (record.expiresAt() <= now) {
            redisTemplate.delete(dKey);
            redisTemplate.delete(userCodeKey(normalizeUserCode(record.userCode())));
            return PollTokenOutcome.expired();
        }

        if (record.status() == Status.PENDING) {
            long remainingSeconds = Math.max(1L, (record.expiresAt() - now + 999L) / 1000L);
            return PollTokenOutcome.pending(
                    new DevicePendingResponse("authorization_pending", POLL_INTERVAL_SECONDS, remainingSeconds)
            );
        }

        if (record.status() == Status.APPROVED && record.userId() != null) {
            // Single-use atomic consumption: if another poll already consumed the key, reject replay
            Boolean deleted = redisTemplate.delete(dKey);
            redisTemplate.delete(userCodeKey(normalizeUserCode(record.userCode())));
            if (!Boolean.TRUE.equals(deleted)) {
                return PollTokenOutcome.expired();
            }

            AuthResponse authResponse = authService.issueTokensForUser(record.userId());
            log.info("Issued JWT pair for TV device code {} (user {})", record.userCode(), record.userId());
            return PollTokenOutcome.approved(authResponse);
        }

        return PollTokenOutcome.expired();
    }

    static String deviceKey(String deviceCode) {
        return "sonus:auth:device:" + deviceCode;
    }

    static String userCodeKey(String normalizedUserCode) {
        return "sonus:auth:device_user:" + normalizedUserCode;
    }

    static String normalizeUserCode(String raw) {
        if (raw == null) {
            return "";
        }
        return raw.replaceAll("[^A-Za-z0-9]", "").toUpperCase(Locale.ROOT);
    }

    private String generateOpaqueDeviceCode() {
        byte[] bytes = new byte[32];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private String generateUniqueUserCode() {
        for (int attempt = 0; attempt < 8; attempt++) {
            String candidate = formatRandomUserCode();
            Boolean exists = redisTemplate.hasKey(userCodeKey(normalizeUserCode(candidate)));
            if (!Boolean.TRUE.equals(exists)) {
                return candidate;
            }
        }
        return formatRandomUserCode();
    }

    private String formatRandomUserCode() {
        StringBuilder sb = new StringBuilder(7);
        for (int i = 0; i < 6; i++) {
            if (i == 3) {
                sb.append('-');
            }
            sb.append(USER_CODE_ALPHABET[secureRandom.nextInt(USER_CODE_ALPHABET.length)]);
        }
        return sb.toString();
    }

    private String serialize(DeviceSessionRecord record) {
        try {
            return objectMapper.writeValueAsString(record);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Failed to serialize device auth session", ex);
        }
    }

    private DeviceSessionRecord deserialize(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readValue(raw, DeviceSessionRecord.class);
        } catch (JsonProcessingException ex) {
            log.warn("Failed to deserialize device auth session: {}", ex.getMessage());
            return null;
        }
    }

    public enum Status {
        PENDING,
        APPROVED
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record DeviceSessionRecord(
            String deviceCode,
            String userCode,
            Status status,
            UUID userId,
            long createdAt,
            long expiresAt
    ) {
    }

    public record PollTokenOutcome(
            OutcomeType type,
            AuthResponse authResponse,
            DevicePendingResponse pendingResponse
    ) {
        public enum OutcomeType {
            APPROVED,
            PENDING,
            EXPIRED
        }

        public static PollTokenOutcome approved(AuthResponse authResponse) {
            return new PollTokenOutcome(OutcomeType.APPROVED, authResponse, null);
        }

        public static PollTokenOutcome pending(DevicePendingResponse pendingResponse) {
            return new PollTokenOutcome(OutcomeType.PENDING, null, pendingResponse);
        }

        public static PollTokenOutcome expired() {
            return new PollTokenOutcome(OutcomeType.EXPIRED, null, null);
        }
    }
}
