from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request

from app.core.security import verify_internal_api_key
from app.models.schemas import (
    AutoplayRecommendationsResponse,
    AutoplayRequest,
    HomeRecommendationsResponse,
)
from app.services.recommendation_service import RecommendationService

router = APIRouter(
    prefix="/internal/recommendations",
    tags=["internal-recommendations"],
    dependencies=[Depends(verify_internal_api_key)],
)


def get_recommendation_service(request: Request) -> RecommendationService:
    return request.app.state.recommendation_service


@router.get("/home", response_model=HomeRecommendationsResponse)
async def get_home_recommendations(
    user_id: UUID = Query(..., description="Target user UUID"),
    limit: int = Query(default=30, ge=1, le=50),
    recommendation_service: RecommendationService = Depends(get_recommendation_service),
) -> HomeRecommendationsResponse:
    return await recommendation_service.get_home_recommendations(
        user_id=user_id,
        limit=limit,
    )


@router.post("/autoplay", response_model=AutoplayRecommendationsResponse)
async def get_autoplay_recommendations(
    payload: AutoplayRequest,
    recommendation_service: RecommendationService = Depends(get_recommendation_service),
) -> AutoplayRecommendationsResponse:
    return await recommendation_service.get_autoplay_recommendations(payload)
