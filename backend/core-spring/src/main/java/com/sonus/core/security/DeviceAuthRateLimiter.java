package com.sonus.core.security;

import com.sonus.core.exception.TooManyRequestsException;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Lightweight Redis-backed fixed-window rate limiter for public Device Code Flow endpoints.
 */
@Component
public class DeviceAuthRateLimiter {

    private static final Logger log = LoggerFactory.getLogger(DeviceAuthRateLimiter.class);

    private static final Duration WINDOW = Duration.ofSeconds(60);
    private static final long MAX_CODE_REQUESTS_PER_WINDOW = 10L;
    private static final long MAX_TOKEN_POLLS_PER_WINDOW = 40L;

    private final StringRedisTemplate redisTemplate;

    public DeviceAuthRateLimiter(StringRedisTemplate redisTemplate) {
        this.redisTemplate = redisTemplate;
    }

    public void checkDeviceCodeLimit(HttpServletRequest request) {
        enforce("device_code", resolveClientIp(request), MAX_CODE_REQUESTS_PER_WINDOW);
    }

    public void checkDeviceTokenLimit(HttpServletRequest request) {
        enforce("device_token", resolveClientIp(request), MAX_TOKEN_POLLS_PER_WINDOW);
    }

    void enforce(String bucket, String clientIp, long maxRequests) {
        String key = "sonus:ratelimit:" + bucket + ":" + clientIp;
        try {
            Long count = redisTemplate.opsForValue().increment(key);
            if (count != null && count == 1L) {
                redisTemplate.expire(key, WINDOW);
            }
            if (count != null && count > maxRequests) {
                Long ttl = redisTemplate.getExpire(key);
                long retryAfter = (ttl != null && ttl > 0L) ? ttl : WINDOW.toSeconds();
                throw new TooManyRequestsException(
                        "Too many requests. Please slow down and try again shortly.",
                        retryAfter
                );
            }
        } catch (TooManyRequestsException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            log.warn("Redis rate limiter unavailable for bucket {}: {}", bucket, ex.getMessage());
        }
    }

    static String resolveClientIp(HttpServletRequest request) {
        if (request == null) {
            return "unknown";
        }
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            String first = forwarded.split(",", 2)[0].trim();
            if (!first.isEmpty()) {
                return first;
            }
        }
        String realIp = request.getHeader("X-Real-IP");
        if (realIp != null && !realIp.isBlank()) {
            return realIp.trim();
        }
        return request.getRemoteAddr() != null ? request.getRemoteAddr() : "unknown";
    }
}
