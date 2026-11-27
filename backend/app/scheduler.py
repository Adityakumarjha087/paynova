"""In-process scheduler (works on a single free instance; no cron or Redis required).

Each job is safe to run concurrently on several instances: collect expiry is a single UPDATE,
mandates lock rows with SKIP LOCKED and use per-run idempotency keys, and webhook deliveries
are claimed with SKIP LOCKED.
"""

from __future__ import annotations

import asyncio
import contextlib

from app.config import get_settings
from app.db import get_sessionmaker
from app.logs import get_logger

log = get_logger(__name__)


async def run_once() -> dict[str, int]:
    from app.gateway.service import deliver_due, expire_stale
    from app.psp.service import expire_collects, run_due_mandates

    sm = get_sessionmaker()
    out: dict[str, int] = {}
    async with sm() as session:
        out["collects_expired"] = await expire_collects(session)
    async with sm() as session:
        out["mandates_run"] = await run_due_mandates(session)
    async with sm() as session:
        out["gateway_payments_expired"] = await expire_stale(session)
    out["webhooks_sent"] = await deliver_due()
    return out


async def _loop() -> None:  # pragma: no cover - timing loop; run_once is tested directly
    interval = get_settings().scheduler_interval_seconds
    while True:
        try:
            result = await run_once()
            if any(result.values()):
                log.info("scheduler_tick", **result)
        except Exception:
            log.exception("scheduler_tick_failed")
        await asyncio.sleep(interval)


class Scheduler:
    def __init__(self) -> None:
        self._task: asyncio.Task[None] | None = None

    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(_loop())

    async def stop(self) -> None:
        if self._task is not None:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None
