"""Realtime notification fan-out for SSE. In-process by default; Redis pub/sub when REDIS_URL is
set so several API replicas can share events. The app never requires Redis."""

from __future__ import annotations

import asyncio
import contextlib
import json
import uuid
from collections import defaultdict
from collections.abc import AsyncIterator
from typing import Any

from app.config import get_settings
from app.logs import get_logger

log = get_logger(__name__)


class MemoryBroker:
    def __init__(self) -> None:
        self._subs: dict[str, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)

    async def publish(self, user_id: uuid.UUID | str, event: dict[str, Any]) -> None:
        for q in list(self._subs.get(str(user_id), ())):
            with contextlib.suppress(asyncio.QueueFull):
                q.put_nowait(event)

    @contextlib.asynccontextmanager
    async def subscribe(
        self, user_id: uuid.UUID | str
    ) -> AsyncIterator[asyncio.Queue[dict[str, Any]]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
        key = str(user_id)
        self._subs[key].add(q)
        try:
            yield q
        finally:
            self._subs[key].discard(q)
            if not self._subs[key]:
                self._subs.pop(key, None)

    def subscriber_count(self, user_id: uuid.UUID | str) -> int:
        return len(self._subs.get(str(user_id), ()))


class RedisBroker(MemoryBroker):  # pragma: no cover - exercised only with Redis available
    """Publishes through Redis; each process relays channel messages to its local queues."""

    def __init__(self, url: str) -> None:
        super().__init__()
        import redis.asyncio as aioredis

        self._redis = aioredis.from_url(url, socket_connect_timeout=0.5)
        self._task: asyncio.Task[None] | None = None

    async def publish(self, user_id: uuid.UUID | str, event: dict[str, Any]) -> None:
        try:
            await self._redis.publish("paynova:events", json.dumps({"u": str(user_id), "e": event}))
        except Exception:
            log.warning("redis_publish_failed_fallback_memory")
            await super().publish(user_id, event)

    async def start(self) -> None:
        async def relay() -> None:
            pubsub = self._redis.pubsub()
            await pubsub.subscribe("paynova:events")
            async for msg in pubsub.listen():
                if msg.get("type") == "message":
                    data = json.loads(msg["data"])
                    await MemoryBroker.publish(self, data["u"], data["e"])

        self._task = asyncio.create_task(relay())


_broker: MemoryBroker | None = None


def get_broker() -> MemoryBroker:
    global _broker
    if _broker is None:
        url = get_settings().redis_url
        _broker = RedisBroker(url) if url else MemoryBroker()
    return _broker
