package com.sonus.core.dto.like;

import java.util.UUID;

public record LikeStatusResponse(
        UUID trackId,
        boolean liked
) {}
