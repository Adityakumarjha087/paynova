"""FastAPI dependencies: DB session, authenticated principals per audience, RBAC."""

from __future__ import annotations

import uuid
from typing import Annotated

import jwt
from fastapi import Depends, Path, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.errors import Forbidden, Unauthorized
from app.models import BankCustomer, PspUser, Role, StaffUser
from app.security import decode_token

bearer = HTTPBearer(auto_error=False)
SessionDep = Annotated[AsyncSession, Depends(get_session)]


def _claims(creds: HTTPAuthorizationCredentials | None, kind: str) -> dict[str, object]:
    if creds is None:
        raise Unauthorized("Missing bearer token")
    try:
        payload = decode_token(creds.credentials)
    except (jwt.PyJWTError, ValueError) as e:
        raise Unauthorized("Invalid or expired token") from e
    if payload.get("kind") != kind:
        raise Forbidden("Token is not valid for this application")
    return payload


async def current_psp_user(
    session: SessionDep, creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
) -> PspUser:
    payload = _claims(creds, "psp")
    user = await session.get(PspUser, uuid.UUID(str(payload["sub"])))
    if user is None or not user.is_active:
        raise Unauthorized("User not found or inactive")
    return user


PspUserDep = Annotated[PspUser, Depends(current_psp_user)]


async def current_merchant(user: PspUserDep) -> PspUser:
    if not user.is_merchant:
        raise Forbidden("Merchant account required")
    return user


MerchantDep = Annotated[PspUser, Depends(current_merchant)]


async def current_bank_customer(
    session: SessionDep,
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    bank_code: Annotated[str, Path()],
) -> BankCustomer:
    payload = _claims(creds, "bank")
    if str(payload.get("bank", "")).upper() != bank_code.upper():
        # A session at one bank never works at another bank's portal.
        raise Forbidden("Session belongs to a different bank")
    customer = await session.get(BankCustomer, uuid.UUID(str(payload["sub"])))
    if customer is None:
        raise Unauthorized("Customer not found")
    return customer


BankCustomerDep = Annotated[BankCustomer, Depends(current_bank_customer)]


async def current_staff(
    session: SessionDep, creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
) -> StaffUser:
    payload = _claims(creds, "staff")
    staff = await session.get(StaffUser, uuid.UUID(str(payload["sub"])))
    if staff is None:
        raise Unauthorized("Staff user not found")
    return staff


StaffDep = Annotated[StaffUser, Depends(current_staff)]


async def platform_admin(staff: StaffDep) -> StaffUser:
    if staff.role != Role.platform_admin:
        raise Forbidden("Platform admin role required")
    return staff


AdminDep = Annotated[StaffUser, Depends(platform_admin)]


def client_ip(request: Request) -> str | None:
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() or (request.client.host if request.client else None)
