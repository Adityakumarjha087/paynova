from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from sqlalchemy import text

from app.config import get_settings
from app.deps import SessionDep

router = APIRouter(tags=["Health"])


@router.get("/health", summary="Liveness")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/health/ready", summary="Readiness (database reachable, migrations applied)")
async def ready(session: SessionDep) -> dict[str, Any]:
    await session.execute(text("SELECT 1 FROM banks LIMIT 1"))
    s = get_settings()
    return {
        "status": "ready",
        "rail": s.rail_provider,
        "gateway": s.gateway_provider,
        "llm": s.llm_provider,
        "redis": bool(s.redis_url),
        "demo_mode": s.demo_mode,
    }
