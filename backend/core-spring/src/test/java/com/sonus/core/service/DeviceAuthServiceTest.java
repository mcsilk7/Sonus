package com.sonus.core.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sonus.core.dto.auth.AuthResponse;
import com.sonus.core.dto.auth.DeviceAuthDtos.DeviceApproveResponse;
import com.sonus.core.dto.auth.DeviceAuthDtos.DeviceCodeResponse;
import com.sonus.core.dto.auth.UserResponse;
import com.sonus.core.exception.BadRequestException;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.exception.TooManyRequestsException;
import com.sonus.core.security.DeviceAuthRateLimiter;
import com.sonus.core.service.DeviceAuthService.PollTokenOutcome;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.mock.web.MockHttpServletRequest;

class DeviceAuthServiceTest {

    private Map<String, String> kvStore;
    private Map<String, Duration> ttlStore;
    private Map<String, AtomicLong> counterStore;
    private AuthService authService;
    private DeviceAuthService deviceAuthService;
    private DeviceAuthRateLimiter rateLimiter;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        kvStore = new ConcurrentHashMap<>();
        ttlStore = new ConcurrentHashMap<>();
        counterStore = new ConcurrentHashMap<>();

        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        authService = mock(AuthService.class);

        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        when(valueOps.get(anyString())).thenAnswer(inv -> kvStore.get(inv.getArgument(0)));
        doAnswer(inv -> {
            String key = inv.getArgument(0);
            String val = inv.getArgument(1);
            Duration ttl = inv.getArgument(2);
            kvStore.put(key, val);
            ttlStore.put(key, ttl);
            return null;
        }).when(valueOps).set(anyString(), anyString(), any(Duration.class));
        when(valueOps.increment(anyString())).thenAnswer(inv -> {
            String key = inv.getArgument(0);
            return counterStore.computeIfAbsent(key, ignored -> new AtomicLong(0)).incrementAndGet();
        });
        when(redisTemplate.hasKey(anyString())).thenAnswer(inv -> kvStore.containsKey(inv.getArgument(0)));
        when(redisTemplate.delete(anyString())).thenAnswer(inv -> kvStore.remove(inv.getArgument(0)) != null);
        when(redisTemplate.expire(anyString(), any(Duration.class))).thenReturn(true);
        when(redisTemplate.getExpire(anyString())).thenReturn(45L);

        deviceAuthService = new DeviceAuthService(redisTemplate, new ObjectMapper(), authService);
        rateLimiter = new DeviceAuthRateLimiter(redisTemplate);
    }

    @Test
    void fullDeviceCodeFlowIssuesSingleUseJwtPair() {
        UUID userId = UUID.randomUUID();
        UserResponse user = new UserResponse(userId, "tv@sonus.app", "tvuser", Instant.now());
        AuthResponse expectedAuth = AuthResponse.of("access-jwt", "refresh-jwt", 900_000L, user);
        when(authService.issueTokensForUser(userId)).thenReturn(expectedAuth);

        // 1. TV requests device code
        DeviceCodeResponse codeRes = deviceAuthService.generateDeviceCode("https://sonus.example.com");
        assertThat(codeRes.deviceCode()).hasSizeGreaterThanOrEqualTo(32);
        assertThat(codeRes.userCode()).matches("[A-Z0-9]{3}-[A-Z0-9]{3}");
        assertThat(codeRes.expiresIn()).isEqualTo(300);
        assertThat(codeRes.verificationUri()).isEqualTo("https://sonus.example.com/tv/activate?code=" + codeRes.userCode());
        assertThat(ttlStore.get(DeviceAuthService.deviceKey(codeRes.deviceCode()))).isEqualTo(Duration.ofSeconds(300));

        // 2. Polling before approval -> PENDING (202)
        PollTokenOutcome pending = deviceAuthService.pollDeviceToken(codeRes.deviceCode());
        assertThat(pending.type()).isEqualTo(PollTokenOutcome.OutcomeType.PENDING);
        assertThat(pending.pendingResponse().status()).isEqualTo("authorization_pending");

        // 3. Logged-in user approves PIN (case-insensitive & without dash)
        String sloppyInput = codeRes.userCode().replace("-", " ").toLowerCase();
        DeviceApproveResponse approveRes = deviceAuthService.approveDeviceCode(userId, sloppyInput);
        assertThat(approveRes.status()).isEqualTo("APPROVED");
        assertThat(approveRes.userCode()).isEqualTo(codeRes.userCode());

        // 4. Polling after approval -> APPROVED (200) with JWT pair
        PollTokenOutcome approved = deviceAuthService.pollDeviceToken(codeRes.deviceCode());
        assertThat(approved.type()).isEqualTo(PollTokenOutcome.OutcomeType.APPROVED);
        assertThat(approved.authResponse().accessToken()).isEqualTo("access-jwt");
        assertThat(approved.authResponse().refreshToken()).isEqualTo("refresh-jwt");

        // 5. Replay poll must fail (single-use key deleted from Redis)
        PollTokenOutcome replay = deviceAuthService.pollDeviceToken(codeRes.deviceCode());
        assertThat(replay.type()).isEqualTo(PollTokenOutcome.OutcomeType.EXPIRED);
    }

    @Test
    void approveRejectsUnknownOrMalformedUserCode() {
        UUID userId = UUID.randomUUID();
        assertThatThrownBy(() -> deviceAuthService.approveDeviceCode(userId, "123"))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> deviceAuthService.approveDeviceCode(userId, "ZZZ-999"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void rateLimiterBlocksExcessiveDeviceCodeRequests() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.addHeader("X-Forwarded-For", "203.0.113.42");

        for (int i = 0; i < 10; i++) {
            rateLimiter.checkDeviceCodeLimit(req);
        }

        assertThatThrownBy(() -> rateLimiter.checkDeviceCodeLimit(req))
                .isInstanceOf(TooManyRequestsException.class);
    }
}
