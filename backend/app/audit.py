"""Audit log of sensitive actions (PIN changes, freezes, deposits, logins, refunds...)."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AuditLog


def audit(
    session: AsyncSession,
    actor_kind: str,
    actor_id: uuid.UUID | None,
    action: str,
    target: str | None = None,
    ip: str | None = None,
    **meta: Any,
) -> None:
    """Add an audit row to the caller's transaction. Never pass secrets in meta."""
    session.add(
        AuditLog(
            actor_kind=actor_kind, actor_id=actor_id, action=action, target=target, ip=ip, meta=meta
        )
    )
