package com.sonus.core.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sonus.core.config.SonusProperties;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class JwtServiceTest {

    private static final String TEST_SECRET_BASE64 =
            "c29udXMtdGVzdC1qd3Qtc2VjcmV0LWtleS1mb3ItdW5pdC10ZXN0cy1vbmx5LTIwMjY=";

    private JwtService jwtService;

    @BeforeEach
    void setUp() {
        SonusProperties properties = new SonusProperties(
                new SonusProperties.Jwt(TEST_SECRET_BASE64, 900_000L, 2_592_000_000L),
                new SonusProperties.MediaService("http://localhost:8000", "test-key"),
                new SonusProperties.Redis("sonus:events", "sonus:playlist-imports"),
                new SonusProperties.Cors(List.of("http://localhost:5173")),
                SonusProperties.PlaylistImport.defaults()
        );
        jwtService = new JwtService(properties);
    }

    @Test
    void shouldGenerateAndValidateAccessToken() {
        UUID userId = UUID.randomUUID();
        String token = jwtService.generateAccessToken(userId, "alice@sonus.app", "alice");

        Claims claims = jwtService.parseAndValidate(token, JwtService.TOKEN_TYPE_ACCESS);

        assertThat(jwtService.extractUserId(claims)).isEqualTo(userId);
        assertThat(claims.get(JwtService.CLAIM_EMAIL, String.class)).isEqualTo("alice@sonus.app");
        assertThat(claims.get(JwtService.CLAIM_USERNAME, String.class)).isEqualTo("alice");
    }

    @Test
    void shouldRejectRefreshTokenWhenAccessTokenExpected() {
        UUID userId = UUID.randomUUID();
        String refreshToken = jwtService.generateRefreshToken(userId, "alice@sonus.app", "alice");

        assertThatThrownBy(() -> jwtService.parseAndValidate(refreshToken, JwtService.TOKEN_TYPE_ACCESS))
                .isInstanceOf(JwtException.class);
    }

    @Test
    void shouldGenerateAndValidateScopedStreamToken() {
        UUID userId = UUID.randomUUID();
        UUID trackId = UUID.randomUUID();
        UUID otherTrackId = UUID.randomUUID();

        String streamToken = jwtService.generateStreamToken(userId, trackId);
        Claims claims = jwtService.parseAndValidateStreamToken(streamToken, trackId);

        assertThat(jwtService.extractUserId(claims)).isEqualTo(userId);
        assertThatThrownBy(() -> jwtService.parseAndValidateStreamToken(streamToken, otherTrackId))
                .isInstanceOf(JwtException.class);
    }
}
