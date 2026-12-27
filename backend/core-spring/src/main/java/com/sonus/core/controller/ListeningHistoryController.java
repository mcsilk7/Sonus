package com.sonus.core.controller;

import com.sonus.core.dto.common.PageResponse;
import com.sonus.core.dto.history.ListeningHistoryResponse;
import com.sonus.core.dto.history.RecordPlayRequest;
import com.sonus.core.dto.history.SyncHistoryRequest;
import com.sonus.core.dto.history.SyncHistoryResponse;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.ListeningHistoryService;
import jakarta.validation.Valid;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/history")
public class ListeningHistoryController {

    private final ListeningHistoryService historyService;

    public ListeningHistoryController(ListeningHistoryService historyService) {
        this.historyService = historyService;
    }

    @GetMapping
    public ResponseEntity<PageResponse<ListeningHistoryResponse>> getHistory(
            @AuthenticationPrincipal SonusUserDetails principal,
            @RequestParam(name = "page", defaultValue = "0") int page,
            @RequestParam(name = "size", defaultValue = "20") int size
    ) {
        Pageable pageable = PageRequest.of(Math.max(0, page), Math.min(Math.max(1, size), 100));
        return ResponseEntity.ok(historyService.getUserHistory(principal.getUserId(), pageable));
    }

    @PostMapping
    public ResponseEntity<ListeningHistoryResponse> recordPlay(
            @AuthenticationPrincipal SonusUserDetails principal,
            @Valid @RequestBody RecordPlayRequest request
    ) {
        ListeningHistoryResponse saved = historyService.recordPlay(principal.getUserId(), request);
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    @PostMapping("/sync")
    public ResponseEntity<SyncHistoryResponse> syncOfflineHistory(
            @AuthenticationPrincipal SonusUserDetails principal,
            @Valid @RequestBody SyncHistoryRequest request
    ) {
        SyncHistoryResponse synced = historyService.syncOfflineHistory(principal.getUserId(), request);
        return ResponseEntity.status(HttpStatus.CREATED).body(synced);
    }
}
