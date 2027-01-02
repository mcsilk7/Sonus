from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import AsyncIterator
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse

from app.core.db import TrackRecord
from app.core.security import verify_internal_api_key
from app.models.schemas import (
    CacheTriggerResponse,
    PresignResponse,
    ResolvedStreamInfo,
    SearchResponse,
    SourceProvider,
)
from app.services.audio_validator import (
    detect_audio_container_from_bytes,
    detect_poisoned_bytes,
    is_hls_bytes,
    is_hls_content_type,
    normalize_audio_mime_type,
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
    compat: str | None = Query(default=None, description="Optional TV/Cast compatibility format (e.g. mp3)"),
    range_header: str | None = Header(default=None, alias="Range"),
    media_service: MediaService = Depends(get_media_service),
    http_client: httpx.AsyncClient = Depends(get_http_client),
) -> StreamingResponse:
    try:
        track = await media_service.get_track(track_id)
    except TrackNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    if compat and compat.strip().lower() == "mp3":
        try:
            mp3_path = await media_service.ensure_cast_mp3_file(track)
        except MediaResolutionError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
        return _serve_local_file_with_range(mp3_path, range_header, media_type="audio/mpeg")

    if track.source_provider == SourceProvider.LOCAL:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="LOCAL tracks must be fetched via presigned URL",
        )

    try:
        resolved = await media_service.resolve_stream(track)
    except MediaResolutionError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

    # Never send raw `.m3u8` / HLS manifests to clients (<audio> throws DEMUXER_ERROR_COULD_NOT_OPEN).
    # Transcode HLS-only tracks on-the-fly through ffmpeg to standard MP3 192k and cache the output.
    if media_service.is_hls_stream(resolved):
        return await _stream_hls_with_retry(media_service, track, resolved)

    upstream, resolved = await _open_progressive_with_retry(
        media_service, http_client, track, resolved, range_header
    )

    upstream_ct = upstream.headers.get("Content-Type")
    if is_hls_content_type(upstream_ct):
        await upstream.aclose()
        logger.info(
            "Upstream returned HLS Content-Type (%s) for track %s; switching to live ffmpeg MP3 transcode",
            upstream_ct,
            track.id,
        )
        hls_resolved = resolved.model_copy(
            update={"isHls": True, "mimeType": "audio/mpeg", "extension": "mp3"}
        )
        return await _stream_hls_with_retry(media_service, track, hls_resolved)

    # Peek first chunk before sending HTTP 200/206 so we never proxy raw `#EXTM3U`, HTML, or JSON errors
    byte_iter = upstream.aiter_bytes(chunk_size=65536)
    first_chunk = await _read_first_non_empty_chunk(byte_iter)

    if not first_chunk:
        await upstream.aclose()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Upstream audio stream returned an empty payload",
        )

    if is_hls_bytes(first_chunk):
        await upstream.aclose()
        logger.info(
            "Upstream body for track %s started with #EXTM3U; switching to live ffmpeg MP3 transcode",
            track.id,
        )
        hls_resolved = resolved.model_copy(
            update={"isHls": True, "mimeType": "audio/mpeg", "extension": "mp3"}
        )
        return await _stream_hls_with_retry(media_service, track, hls_resolved)

    poison_reason = detect_poisoned_bytes(first_chunk)
    if poison_reason is not None:
        await upstream.aclose()
        logger.warning(
            "Upstream progressive stream for track %s returned poisoned payload (%s); refreshing once",
            track.id,
            poison_reason,
        )
        try:
            refreshed = await media_service.resolve_stream(track, force_refresh=True)
        except MediaResolutionError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

        if media_service.is_hls_stream(refreshed):
            return await _stream_hls_with_retry(media_service, track, refreshed)

        upstream = await _open_upstream(
            http_client, refreshed.streamUrl, refreshed.httpHeaders, range_header
        )
        if upstream.status_code >= 400:
            code = upstream.status_code
            await upstream.aclose()
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Upstream media source returned HTTP {code}",
            )
        upstream_ct = upstream.headers.get("Content-Type")
        if is_hls_content_type(upstream_ct):
            await upstream.aclose()
            return await _stream_hls_with_retry(
                media_service,
                track,
                refreshed.model_copy(update={"isHls": True, "mimeType": "audio/mpeg", "extension": "mp3"}),
            )
        byte_iter = upstream.aiter_bytes(chunk_size=65536)
        first_chunk = await _read_first_non_empty_chunk(byte_iter)
        if not first_chunk:
            await upstream.aclose()
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Refreshed upstream audio stream returned an empty payload",
            )
        if is_hls_bytes(first_chunk):
            await upstream.aclose()
            return await _stream_hls_with_retry(
                media_service,
                track,
                refreshed.model_copy(update={"isHls": True, "mimeType": "audio/mpeg", "extension": "mp3"}),
            )
        poison_after = detect_poisoned_bytes(first_chunk)
        if poison_after is not None:
            await upstream.aclose()
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Upstream media source returned invalid audio payload ({poison_after})",
            )
        resolved = refreshed

    if not track.is_cached:
        media_service.schedule_background_cache(track, resolved)

    response_headers: dict[str, str] = {"Accept-Ranges": "bytes"}
    for header_name in ("Content-Length", "Content-Range", "Accept-Ranges"):
        header_val = upstream.headers.get(header_name)
        if header_val:
            response_headers[header_name] = header_val

    detected_from_bytes = (
        detect_audio_container_from_bytes(first_chunk)
        if (not range_header or range_header.strip().lower().startswith("bytes=0-"))
        else None
    )
    if detected_from_bytes is not None:
        content_type = detected_from_bytes[0]
    else:
        content_type = normalize_audio_mime_type(
            upstream_ct if upstream_ct else resolved.mimeType,
            resolved.extension,
        )

    async def stream_chunks() -> AsyncIterator[bytes]:
        try:
            yield first_chunk
            async for chunk in byte_iter:
                if chunk:
                    yield chunk
        finally:
            await upstream.aclose()

    return StreamingResponse(
        stream_chunks(),
        status_code=upstream.status_code,
        media_type=content_type,
        headers=response_headers,
    )


async def _stream_hls_with_retry(
    media_service: MediaService,
    track: TrackRecord,
    resolved: ResolvedStreamInfo,
) -> StreamingResponse:
    try:
        chunks = await media_service.open_live_hls_mp3_stream(track, resolved)
    except MediaResolutionError as first_exc:
        logger.warning(
            "Initial live HLS transcode failed for track %s (%s); refreshing URL once",
            track.id,
            first_exc,
        )
        try:
            refreshed = await media_service.resolve_stream(track, force_refresh=True)
            chunks = await media_service.open_live_hls_mp3_stream(track, refreshed)
        except MediaResolutionError as retry_exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=str(retry_exc),
            ) from retry_exc

    return StreamingResponse(
        chunks,
        status_code=status.HTTP_200_OK,
        media_type="audio/mpeg",
        headers={
            "Accept-Ranges": "none",
            "Cache-Control": "no-store",
        },
    )


async def _open_progressive_with_retry(
    media_service: MediaService,
    http_client: httpx.AsyncClient,
    track: TrackRecord,
    resolved: ResolvedStreamInfo,
    range_header: str | None,
) -> tuple[httpx.Response, ResolvedStreamInfo]:
    upstream = await _open_upstream(
        http_client, resolved.streamUrl, resolved.httpHeaders, range_header
    )

    # If a cached upstream URL expired (403/410), refresh once via yt-dlp and retry.
    if upstream.status_code in (403, 410):
        await upstream.aclose()
        try:
            resolved = await media_service.resolve_stream(track, force_refresh=True)
        except MediaResolutionError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
        upstream = await _open_upstream(
            http_client, resolved.streamUrl, resolved.httpHeaders, range_header
        )

    if upstream.status_code >= 400:
        status_code = upstream.status_code
        await upstream.aclose()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Upstream media source returned HTTP {status_code}",
        )

    return upstream, resolved


async def _read_first_non_empty_chunk(byte_iter: AsyncIterator[bytes]) -> bytes:
    async for chunk in byte_iter:
        if chunk:
            return chunk
    return b""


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


_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$", re.IGNORECASE)


def _serve_local_file_with_range(
    file_path: Path,
    range_header: str | None,
    media_type: str = "audio/mpeg",
) -> StreamingResponse:
    file_size = file_path.stat().st_size
    start = 0
    end = file_size - 1
    status_code = status.HTTP_200_OK
    headers: dict[str, str] = {
        "Accept-Ranges": "bytes",
    }

    if range_header:
        match = _RANGE_RE.match(range_header.strip())
        if match:
            raw_start, raw_end = match.group(1), match.group(2)
            if raw_start == "" and raw_end != "":
                suffix_len = int(raw_end)
                start = max(0, file_size - suffix_len)
                end = file_size - 1
            else:
                start = int(raw_start) if raw_start else 0
                end = int(raw_end) if raw_end else file_size - 1

            if start >= file_size or start < 0 or end < start:
                raise HTTPException(
                    status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE,
                    detail="Requested Range Not Satisfiable",
                    headers={"Content-Range": f"bytes */{file_size}"},
                )
            end = min(end, file_size - 1)
            status_code = status.HTTP_206_PARTIAL_CONTENT
            headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"

    content_length = (end - start) + 1
    headers["Content-Length"] = str(content_length)

    async def file_iterator() -> AsyncIterator[bytes]:
        remaining = content_length
        with file_path.open("rb") as f:
            f.seek(start)
            while remaining > 0:
                chunk = f.read(min(65536, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    return StreamingResponse(
        file_iterator(),
        status_code=status_code,
        media_type=media_type,
        headers=headers,
    )
