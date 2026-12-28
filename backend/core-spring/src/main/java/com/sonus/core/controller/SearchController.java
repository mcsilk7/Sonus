package com.sonus.core.controller;

import com.sonus.core.domain.enums.SourceProvider;
import com.sonus.core.dto.explore.SearchSuggestionsResponse;
import com.sonus.core.dto.search.SearchResponse;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.MetadataExploreService;
import com.sonus.core.service.SearchService;
import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/search")
public class SearchController {

    private final SearchService searchService;
    private final MetadataExploreService metadataExploreService;

    public SearchController(
            SearchService searchService,
            MetadataExploreService metadataExploreService
    ) {
        this.searchService = searchService;
        this.metadataExploreService = metadataExploreService;
    }

    @GetMapping
    public ResponseEntity<SearchResponse> search(
            @AuthenticationPrincipal SonusUserDetails principal,
            @RequestParam(name = "q") String query,
            @RequestParam(name = "providers", required = false) List<SourceProvider> providers,
            @RequestParam(name = "limit", defaultValue = "10") int limit
    ) {
        return ResponseEntity.ok(searchService.search(principal.getUserId(), query, providers, limit));
    }

    @GetMapping("/suggestions")
    public ResponseEntity<SearchSuggestionsResponse> getSuggestions(
            @RequestParam(name = "q") String query
    ) {
        return ResponseEntity.ok(metadataExploreService.getSearchSuggestions(query));
    }
}
