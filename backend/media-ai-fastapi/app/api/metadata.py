from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request

from app.core.security import verify_internal_api_key
from app.models.schemas import (
    AlbumDetailResponse,
    ArtistDetailResponse,
    ExploreChartsResponse,
    ExplorePlaylistDetailResponse,
    LyricsResponse,
    MoodCategoriesResponse,
    MoodPlaylistsResponse,
    PopularPlaylistsResponse,
    SearchSuggestionsResponse,
)
from app.services.metadata_service import MetadataService

router = APIRouter(
    prefix="/internal",
    tags=["internal-metadata-explore"],
    dependencies=[Depends(verify_internal_api_key)],
)


def get_metadata_service(request: Request) -> MetadataService:
    return request.app.state.metadata_service


@router.get("/tracks/lyrics/search", response_model=LyricsResponse)
async def search_track_lyrics(
    artist: str = Query(default="", max_length=256),
    title: str = Query(..., min_length=1, max_length=256),
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> LyricsResponse:
    return await metadata_service.search_lyrics_by_metadata(artist=artist, title=title)


@router.get("/tracks/{external_id}/lyrics", response_model=LyricsResponse)
async def get_track_lyrics(
    external_id: str,
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> LyricsResponse:
    return await metadata_service.get_lyrics(external_id)


@router.get("/search/suggestions", response_model=SearchSuggestionsResponse)
async def get_search_suggestions(
    q: str = Query(..., min_length=1, max_length=200),
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> SearchSuggestionsResponse:
    return await metadata_service.get_search_suggestions(q)


@router.get("/artists/{browse_id}", response_model=ArtistDetailResponse)
async def get_artist(
    browse_id: str,
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> ArtistDetailResponse:
    return await metadata_service.get_artist(browse_id)


@router.get("/albums/{browse_id}", response_model=AlbumDetailResponse)
async def get_album(
    browse_id: str,
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> AlbumDetailResponse:
    return await metadata_service.get_album(browse_id)


@router.get("/explore/charts", response_model=ExploreChartsResponse)
async def get_explore_charts(
    country: str = Query(default="PL", min_length=2, max_length=2),
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> ExploreChartsResponse:
    return await metadata_service.get_charts(country=country)


@router.get("/explore/moods", response_model=MoodCategoriesResponse)
async def get_explore_moods(
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> MoodCategoriesResponse:
    return await metadata_service.get_mood_categories()


@router.get("/explore/moods/{params}", response_model=MoodPlaylistsResponse)
async def get_explore_mood_playlists(
    params: str,
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> MoodPlaylistsResponse:
    return await metadata_service.get_mood_playlists(params=params)


@router.get("/explore/popular-playlists", response_model=PopularPlaylistsResponse)
async def get_explore_popular_playlists(
    country: str = Query(default="PL", min_length=2, max_length=2),
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> PopularPlaylistsResponse:
    return await metadata_service.get_popular_playlists(country=country)


@router.get("/explore/playlists/{playlist_id}", response_model=ExplorePlaylistDetailResponse)
async def get_explore_playlist(
    playlist_id: str,
    limit: int = Query(default=50, ge=1, le=100),
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> ExplorePlaylistDetailResponse:
    return await metadata_service.get_explore_playlist(playlist_id=playlist_id, limit=limit)
