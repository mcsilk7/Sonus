from __future__ import annotations

import logging
from typing import AsyncIterator
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse

from app.core.security import verify_internal_api_key
from app.models.schemas import (
    CacheTriggerResponse,
    PresignResponse,
    SearchResponse,
    SourceProvider,
)
from app.services.media_service import (
    MediaResolutionError,
    MediaService,
    TrackNotCachedError,
    TrackNotFoundError,
)

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/internal/v1",
    tags=["internal-media"],
    dependencies=[Depends(verify_internal_api_key)],
)


def get_media_service(request: Request) -> MediaService:
    return request.app.state.media_service


def get_http_client(request: Request) -> httpx.AsyncClient:
    return request.app.state.http_client


@router.get("/search", response_model=SearchResponse)
async def search_tracks(
    q: str = Query(..., min_length=1, max_length=256),
    providers: list[SourceProvider] = Query(
        default=[SourceProvider.YOUTUBE, SourceProvider.SOUNDCLOUD, SourceProvider.LOCAL]
    ),
    limit: int = Query(default=10, ge=1, le=25),
    media_service: MediaService = Depends(get_media_service),
) -> SearchResponse:
    return await media_service.search(q.strip(), providers, limit)


@router.get("/media/{track_id}/presign", response_model=PresignResponse)
async def presign_track(
    track_id: UUID,
    media_service: MediaService = Depends(get_media_service),
) -> PresignResponse:
    try:
        return await media_service.get_presigned_url(track_id)
    except TrackNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except TrackNotCachedError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/media/{track_id}/cache", response_model=CacheTriggerResponse)
async def trigger_background_cache(
    track_id: UUID,
    media_service: MediaService = Depends(get_media_service),
) -> CacheTriggerResponse:
    try:
        track = await media_service.get_track(track_id)
    except TrackNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    if track.is_cached or track.source_provider == SourceProvider.LOCAL:
        return CacheTriggerResponse(trackId=track_id, status="ALREADY_CACHED")

    try:
        resolved = await media_service.resolve_stream(track)
    except MediaResolutionError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

    media_service.schedule_background_cache(track, resolved)
    return CacheTriggerResponse(trackId=track_id, status="CACHING_SCHEDULED")


@router.get("/media/{track_id}/stream")
async def stream_track(
    track_id: UUID,
    range_header: str | None = Header(default=None, alias="Range"),
    media_service: MediaService = Depends(get_media_service),
    http_client: httpx.AsyncClient = Depends(get_http_client),
) -> StreamingResponse:
    try:
        track = await media_service.get_track(track_id)
    except TrackNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    if track.source_provider == SourceProvider.LOCAL:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="LOCAL tracks must be fetched via presigned URL",
        )

    try:
        resolved = await media_service.resolve_stream(track)
    except MediaResolutionError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

    upstream = await _open_upstream(http_client, resolved.streamUrl, resolved.httpHeaders, range_header)

    # If a cached upstream URL expired (403/410), refresh once via yt-dlp and retry.
    if upstream.status_code in (403, 410):
        await upstream.aclose()
        try:
            resolved = await media_service.resolve_stream(track, force_refresh=True)
        except MediaResolutionError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
        upstream = await _open_upstream(http_client, resolved.streamUrl, resolved.httpHeaders, range_header)

    if upstream.status_code >= 400:
        status_code = upstream.status_code
        await upstream.aclose()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Upstream media source returned HTTP {status_code}",
        )

    if not track.is_cached:
        media_service.schedule_background_cache(track, resolved)

    response_headers: dict[str, str] = {"Accept-Ranges": "bytes"}
    for header_name in ("Content-Length", "Content-Range", "Accept-Ranges"):
        header_val = upstream.headers.get(header_name)
        if header_val:
            response_headers[header_name] = header_val

    content_type = upstream.headers.get("Content-Type") or resolved.mimeType

    async def stream_chunks() -> AsyncIterator[bytes]:
        try:
            async for chunk in upstream.aiter_bytes(chunk_size=65536):
                yield chunk
        finally:
            await upstream.aclose()

    return StreamingResponse(
        stream_chunks(),
        status_code=upstream.status_code,
        media_type=content_type,
        headers=response_headers,
    )


async def _open_upstream(
    http_client: httpx.AsyncClient,
    url: str,
    base_headers: dict[str, str],
    range_header: str | None,
) -> httpx.Response:
    headers = dict(base_headers)
    if range_header:
        headers["Range"] = range_header
    req = http_client.build_request("GET", url, headers=headers)
    try:
        return await http_client.send(req, stream=True)
    except httpx.HTTPError as exc:
        logger.error("Failed to connect to upstream stream %s: %s", url, exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to connect to upstream media stream",
        ) from exc
