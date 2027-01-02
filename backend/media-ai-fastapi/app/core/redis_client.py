from __future__ import annotations

import json
from typing import Any
from uuid import UUID

import redis.asyncio as aioredis
from redis.exceptions import ResponseError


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

    async def delete_resolved_stream(self, track_id: UUID) -> None:
        await self._client.delete(self._stream_key(track_id))

    async def get_json(self, key: str) -> Any | None:
        raw = await self._client.get(key)
        if not raw:
            return None
        return json.loads(raw)

    async def set_json(self, key: str, value: Any, ttl_seconds: int) -> None:
        await self._client.set(
            key,
            json.dumps(value, ensure_ascii=False),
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

    async def acquire_ml_lock(self, track_id: UUID, ttl_seconds: int) -> bool:
        acquired = await self._client.set(
            self._ml_lock_key(track_id),
            "1",
            nx=True,
            ex=ttl_seconds,
        )
        return bool(acquired)

    async def release_ml_lock(self, track_id: UUID) -> None:
        await self._client.delete(self._ml_lock_key(track_id))

    # -------------------------------------------------------------------------
    # Redis Streams (sonus:events)
    # -------------------------------------------------------------------------

    async def publish_event(self, stream_key: str, fields: dict[str, str]) -> str:
        msg_id = await self._client.xadd(stream_key, fields)
        return str(msg_id)

    async def ensure_consumer_group(self, stream_key: str, group_name: str) -> None:
        try:
            await self._client.xgroup_create(
                name=stream_key,
                groupname=group_name,
                id="0",
                mkstream=True,
            )
        except ResponseError as exc:
            if "BUSYGROUP" not in str(exc):
                raise

    async def read_group_messages(
        self,
        stream_key: str,
        group_name: str,
        consumer_name: str,
        stream_id: str = ">",
        count: int = 10,
        block_ms: int | None = 5000,
    ) -> list[tuple[str, dict[str, str]]]:
        response = await self._client.xreadgroup(
            groupname=group_name,
            consumername=consumer_name,
            streams={stream_key: stream_id},
            count=count,
            block=block_ms,
        )
        if not response:
            return []

        messages: list[tuple[str, dict[str, str]]] = []
        for _stream, entries in response:
            for message_id, data in entries:
                messages.append((str(message_id), dict(data)))
        return messages

    async def ack_message(self, stream_key: str, group_name: str, message_id: str) -> None:
        await self._client.xack(stream_key, group_name, message_id)

    @staticmethod
    def _stream_key(track_id: UUID) -> str:
        return f"sonus:resolved_stream:{track_id}"

    @staticmethod
    def _lock_key(track_id: UUID) -> str:
        return f"sonus:cache_lock:{track_id}"

    @staticmethod
    def _ml_lock_key(track_id: UUID) -> str:
        return f"sonus:ml_lock:{track_id}"
