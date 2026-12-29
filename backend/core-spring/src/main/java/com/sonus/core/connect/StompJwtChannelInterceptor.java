package com.sonus.core.connect;

import com.sonus.core.security.JwtService;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.MessagingException;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.stereotype.Component;

/**
 * Authenticates STOMP CONNECT frames using the standard Sonus Bearer JWT.
 * Rejects unauthenticated WebSocket clients before any session registration or command routing.
 */
@Component
public class StompJwtChannelInterceptor implements ChannelInterceptor {

    private static final Logger log = LoggerFactory.getLogger(StompJwtChannelInterceptor.class);

    private final JwtService jwtService;

    public StompJwtChannelInterceptor(JwtService jwtService) {
        this.jwtService = jwtService;
    }

    @Override
    public Message<?> preSend(Message<?> message, MessageChannel channel) {
        StompHeaderAccessor accessor = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
        if (accessor == null) {
            return message;
        }

        if (StompCommand.CONNECT.equals(accessor.getCommand())) {
            String rawToken = resolveToken(accessor);
            if (rawToken == null || rawToken.isBlank()) {
                log.warn("Rejected STOMP CONNECT without Authorization JWT");
                throw new MessagingException("Missing Authorization Bearer token for Sonus Connect");
            }
            try {
                Claims claims = jwtService.parseAndValidate(rawToken, JwtService.TOKEN_TYPE_ACCESS);
                UUID userId = jwtService.extractUserId(claims);
                String username = claims.get(JwtService.CLAIM_USERNAME, String.class);
                accessor.setUser(new StompUserPrincipal(userId, username != null ? username : userId.toString()));
            } catch (JwtException ex) {
                log.warn("Rejected STOMP CONNECT with invalid JWT: {}", ex.getMessage());
                throw new MessagingException("Invalid or expired JWT token for Sonus Connect", ex);
            }
        }
        return message;
    }

    private static String resolveToken(StompHeaderAccessor accessor) {
        String authHeader = firstNativeHeader(accessor, "Authorization");
        if (authHeader == null) {
            authHeader = firstNativeHeader(accessor, "authorization");
        }
        if (authHeader != null) {
            String trimmed = authHeader.trim();
            if (trimmed.regionMatches(true, 0, "Bearer ", 0, 7)) {
                return trimmed.substring(7).trim();
            }
            return trimmed;
        }
        String directToken = firstNativeHeader(accessor, "token");
        return directToken != null ? directToken.trim() : null;
    }

    private static String firstNativeHeader(StompHeaderAccessor accessor, String headerName) {
        List<String> values = accessor.getNativeHeader(headerName);
        if (values == null || values.isEmpty()) {
            return null;
        }
        return values.get(0);
    }
}
