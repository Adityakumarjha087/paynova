"""Shared token endpoints for every audience (PayNova app, bank portals, staff console)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.auth_service import issue_tokens, revoke, rotate
from app.deps import SessionDep
from app.errors import Unauthorized
from app.models import BankCustomer, PspUser, StaffUser
from app.security import TokenClaims

router = APIRouter(prefix="/api/auth", tags=["Auth"])


class RefreshBody(BaseModel):
    refresh_token: str = Field(min_length=20, max_length=200)


@router.post("/refresh", summary="Rotate a refresh token (reuse revokes the session family)")
async def refresh(body: RefreshBody, session: SessionDep) -> dict[str, object]:
    row, family = await rotate(session, body.refresh_token)
    claims: TokenClaims
    sid: uuid.UUID = row.subject_id
    if row.subject_kind == "psp":
        user = await session.get(PspUser, sid)
        if user is None or not user.is_active:
            raise Unauthorized("User not found")
        claims = TokenClaims(sid, "psp", user.role.value)
    elif row.subject_kind == "bank":
        c = await session.get(BankCustomer, sid)
        if c is None:
            raise Unauthorized("Customer not found")
        claims = TokenClaims(sid, "bank", "bank_customer", c.bank.code)
    else:
        s = await session.get(StaffUser, sid)
        if s is None:
            raise Unauthorized("Staff not found")
        claims = TokenClaims(sid, "staff", s.role.value, s.bank.code if s.bank else None)
    tokens = await issue_tokens(session, claims, family)
    await session.commit()
    return tokens


@router.post("/logout", status_code=204)
async def logout(body: RefreshBody, session: SessionDep) -> None:
    await revoke(session, body.refresh_token)
    await session.commit()
