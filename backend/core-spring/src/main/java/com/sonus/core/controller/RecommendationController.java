package com.sonus.core.controller;

import com.sonus.core.dto.recommendation.AutoplayRecommendationsResponse;
import com.sonus.core.dto.recommendation.AutoplayRequest;
import com.sonus.core.dto.recommendation.HomeRecommendationsResponse;
import com.sonus.core.security.SonusUserDetails;
import com.sonus.core.service.RecommendationService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/recommendations")
public class RecommendationController {

    private final RecommendationService recommendationService;

    public RecommendationController(RecommendationService recommendationService) {
        this.recommendationService = recommendationService;
    }

    @GetMapping("/home")
    public ResponseEntity<HomeRecommendationsResponse> getHomeRecommendations(
            @AuthenticationPrincipal SonusUserDetails principal,
            @RequestParam(name = "limit", defaultValue = "30") int limit
    ) {
        return ResponseEntity.ok(
                recommendationService.getHomeRecommendations(principal.getUserId(), limit)
        );
    }

    @PostMapping("/autoplay")
    public ResponseEntity<AutoplayRecommendationsResponse> getAutoplayRecommendations(
            @AuthenticationPrincipal SonusUserDetails principal,
            @Valid @RequestBody AutoplayRequest request
    ) {
        return ResponseEntity.ok(
                recommendationService.getAutoplayRecommendations(principal.getUserId(), request)
        );
    }
}
