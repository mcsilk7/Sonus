from __future__ import annotations

import json
from typing import Any
from uuid import UUID

import redis.asyncio as aioredis


class RedisCache:
    def __init__(self, redis_url: str) -> None:
        self._client = aioredis.from_url(
            redis_url,
            encoding="utf-8",
            decode_responses=True,
        )

    async def ping(self) -> bool:
        return bool(await self._client.ping())

    async def close(self) -> None:
        await self._client.aclose()

    async def get_resolved_stream(self, track_id: UUID) -> dict[str, Any] | None:
        raw = await self._client.get(self._stream_key(track_id))
        if not raw:
            return None
        return json.loads(raw)

    async def set_resolved_stream(
        self, track_id: UUID, data: dict[str, Any], ttl_seconds: int
    ) -> None:
        await self._client.set(
            self._stream_key(track_id),
            json.dumps(data),
            ex=ttl_seconds,
        )

    async def acquire_cache_lock(self, track_id: UUID, ttl_seconds: int) -> bool:
        acquired = await self._client.set(
            self._lock_key(track_id),
            "1",
            nx=True,
            ex=ttl_seconds,
        )
        return bool(acquired)

    async def release_cache_lock(self, track_id: UUID) -> None:
        await self._client.delete(self._lock_key(track_id))

    @staticmethod
    def _stream_key(track_id: UUID) -> str:
        return f"sonus:resolved_stream:{track_id}"

    @staticmethod
    def _lock_key(track_id: UUID) -> str:
        return f"sonus:cache_lock:{track_id}"
