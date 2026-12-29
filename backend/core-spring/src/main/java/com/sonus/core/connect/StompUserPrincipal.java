package com.sonus.core.connect;

import java.security.Principal;
import java.util.UUID;

public record StompUserPrincipal(UUID userId, String username) implements Principal {

    @Override
    public String getName() {
        return userId.toString();
    }
}
