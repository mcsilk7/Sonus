package com.sonus.core.dto.history;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.util.List;

public record SyncHistoryRequest(
        @NotEmpty(message = "entries must not be empty")
        @Size(max = 500, message = "at most 500 entries can be synced per batch")
        List<@Valid OfflineHistoryEntryRequest> entries
) {}
