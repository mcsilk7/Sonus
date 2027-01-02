package com.sonus.core.service;

import com.sonus.core.domain.entity.User;
import com.sonus.core.dto.auth.AuthResponse;
import com.sonus.core.dto.auth.LoginRequest;
import com.sonus.core.dto.auth.RefreshTokenRequest;
import com.sonus.core.dto.auth.RegisterRequest;
import com.sonus.core.dto.auth.UserResponse;
import com.sonus.core.exception.ConflictException;
import com.sonus.core.exception.ResourceNotFoundException;
import com.sonus.core.exception.UnauthorizedException;
import com.sonus.core.repository.UserRepository;
import com.sonus.core.security.JwtService;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import java.util.Locale;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuthService {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;

    public AuthService(
            UserRepository userRepository,
            PasswordEncoder passwordEncoder,
            JwtService jwtService
    ) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
    }

    @Transactional
    public AuthResponse register(RegisterRequest request) {
        String normalizedEmail = request.email().trim().toLowerCase(Locale.ROOT);
        String trimmedUsername = request.username().trim();

        if (userRepository.existsByEmailIgnoreCase(normalizedEmail)) {
            throw new ConflictException("An account with this email already exists");
        }
        if (userRepository.existsByUsernameIgnoreCase(trimmedUsername)) {
            throw new ConflictException("This username is already taken");
        }

        String passwordHash = passwordEncoder.encode(request.password());
        User user = userRepository.save(new User(normalizedEmail, trimmedUsername, passwordHash));
        return issueTokens(user);
    }

    @Transactional(readOnly = true)
    public AuthResponse login(LoginRequest request) {
        String identifier = request.identifier().trim();
        User user = userRepository.findByEmailIgnoreCase(identifier)
                .or(() -> userRepository.findByUsernameIgnoreCase(identifier))
                .orElseThrow(() -> new UnauthorizedException("Invalid credentials"));

        if (!passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            throw new UnauthorizedException("Invalid credentials");
        }

        return issueTokens(user);
    }

    @Transactional(readOnly = true)
    public AuthResponse refresh(RefreshTokenRequest request) {
        Claims claims;
        UUID userId;
        try {
            claims = jwtService.parseAndValidate(request.refreshToken().trim(), JwtService.TOKEN_TYPE_REFRESH);
            userId = jwtService.extractUserId(claims);
        } catch (JwtException ex) {
            throw new UnauthorizedException("Invalid or expired refresh token");
        }

        User user = userRepository.findById(userId)
                .orElseThrow(() -> new UnauthorizedException("User no longer exists"));

        return issueTokens(user);
    }

    @Transactional(readOnly = true)
    public UserResponse getProfile(UUID userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResourceNotFoundException("User not found"));
        return UserResponse.from(user);
    }

    @Transactional(readOnly = true)
    public AuthResponse issueTokensForUser(UUID userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new UnauthorizedException("User no longer exists"));
        return issueTokens(user);
    }

    private AuthResponse issueTokens(User user) {
        String accessToken = jwtService.generateAccessToken(user.getId(), user.getEmail(), user.getUsername());
        String refreshToken = jwtService.generateRefreshToken(user.getId(), user.getEmail(), user.getUsername());
        return AuthResponse.of(
                accessToken,
                refreshToken,
                jwtService.getAccessExpirationMs(),
                UserResponse.from(user)
        );
    }
}
