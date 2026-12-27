package com.sonus.core.security;

import com.sonus.core.config.SonusProperties;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.io.Decoders;
import io.jsonwebtoken.io.DecodingException;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;
import javax.crypto.SecretKey;
import org.springframework.stereotype.Service;

@Service
public class JwtService {

    public static final String CLAIM_TOKEN_TYPE = "token_type";
    public static final String CLAIM_EMAIL = "email";
    public static final String CLAIM_USERNAME = "username";
    public static final String CLAIM_TRACK_ID = "track_id";
    public static final String TOKEN_TYPE_ACCESS = "ACCESS";
    public static final String TOKEN_TYPE_REFRESH = "REFRESH";
    public static final String TOKEN_TYPE_STREAM = "STREAM";
    public static final long STREAM_TOKEN_EXPIRATION_MS = 600_000L;

    private final SecretKey signingKey;
    private final long accessExpirationMs;
    private final long refreshExpirationMs;

    public JwtService(SonusProperties properties) {
        SonusProperties.Jwt jwtConfig = properties.jwt();
        this.signingKey = resolveSigningKey(jwtConfig.secret());
        this.accessExpirationMs = jwtConfig.accessExpirationMs();
        this.refreshExpirationMs = jwtConfig.refreshExpirationMs();
    }

    public String generateAccessToken(UUID userId, String email, String username) {
        return buildToken(userId, email, username, TOKEN_TYPE_ACCESS, accessExpirationMs);
    }

    public String generateRefreshToken(UUID userId, String email, String username) {
        return buildToken(userId, email, username, TOKEN_TYPE_REFRESH, refreshExpirationMs);
    }

    public String generateStreamToken(UUID userId, UUID trackId) {
        Instant now = Instant.now();
        Instant expiry = now.plusMillis(STREAM_TOKEN_EXPIRATION_MS);
        return Jwts.builder()
                .id(UUID.randomUUID().toString())
                .subject(userId.toString())
                .claim(CLAIM_TOKEN_TYPE, TOKEN_TYPE_STREAM)
                .claim(CLAIM_TRACK_ID, trackId.toString())
                .issuedAt(Date.from(now))
                .expiration(Date.from(expiry))
                .signWith(signingKey, Jwts.SIG.HS256)
                .compact();
    }

    public Claims parseAndValidateStreamToken(String token, UUID expectedTrackId) {
        Claims claims = parseAndValidate(token, TOKEN_TYPE_STREAM);
        String tokenTrackId = claims.get(CLAIM_TRACK_ID, String.class);
        if (!expectedTrackId.toString().equals(tokenTrackId)) {
            throw new JwtException("Stream token does not match requested track");
        }
        return claims;
    }

    public long getAccessExpirationMs() {
        return accessExpirationMs;
    }

    public Claims parseAndValidate(String token, String expectedTokenType) {
        Claims claims = Jwts.parser()
                .verifyWith(signingKey)
                .build()
                .parseSignedClaims(token)
                .getPayload();

        String tokenType = claims.get(CLAIM_TOKEN_TYPE, String.class);
        if (!expectedTokenType.equals(tokenType)) {
            throw new JwtException("Invalid token type: expected " + expectedTokenType);
        }
        return claims;
    }

    public UUID extractUserId(Claims claims) {
        try {
            return UUID.fromString(claims.getSubject());
        } catch (IllegalArgumentException ex) {
            throw new JwtException("Invalid subject UUID in token", ex);
        }
    }

    private String buildToken(
            UUID userId,
            String email,
            String username,
            String tokenType,
            long expirationMs
    ) {
        Instant now = Instant.now();
        Instant expiry = now.plusMillis(expirationMs);

        return Jwts.builder()
                .id(UUID.randomUUID().toString())
                .subject(userId.toString())
                .claim(CLAIM_TOKEN_TYPE, tokenType)
                .claim(CLAIM_EMAIL, email)
                .claim(CLAIM_USERNAME, username)
                .issuedAt(Date.from(now))
                .expiration(Date.from(expiry))
                .signWith(signingKey, Jwts.SIG.HS256)
                .compact();
    }

    private static SecretKey resolveSigningKey(String configuredSecret) {
        if (configuredSecret == null || configuredSecret.isBlank()) {
            throw new IllegalStateException("sonus.jwt.secret must be configured");
        }
        byte[] keyBytes;
        try {
            keyBytes = Decoders.BASE64.decode(configuredSecret.trim());
        } catch (DecodingException | IllegalArgumentException ex) {
            keyBytes = configuredSecret.trim().getBytes(StandardCharsets.UTF_8);
        }
        if (keyBytes.length < 32) {
            throw new IllegalStateException("sonus.jwt.secret must be at least 256 bits (32 bytes)");
        }
        return Keys.hmacShaKeyFor(keyBytes);
    }
}
