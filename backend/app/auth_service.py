"""Token issuance with rotating refresh tokens and reuse detection, plus simulated OTPs."""

from __future__ import annotations

import secrets
import uuid
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.errors import AppError, Unauthorized
from app.logs import get_logger
from app.models import Otp, RefreshToken, utcnow
from app.security import (
    TokenClaims,
    create_access_token,
    hash_secret,
    new_refresh_token,
    sha256_hex,
    verify_secret,
)

log = get_logger(__name__)


async def issue_tokens(
    session: AsyncSession, claims: TokenClaims, family_id: uuid.UUID | None = None
) -> dict[str, object]:
    s = get_settings()
    raw, digest = new_refresh_token()
    session.add(
        RefreshToken(
            subject_kind=claims.kind,
            subject_id=claims.subject_id,
            family_id=family_id or uuid.uuid4(),
            token_hash=digest,
            expires_at=utcnow() + timedelta(days=s.refresh_token_days),
        )
    )
    return {
        "access_token": create_access_token(claims),
        "refresh_token": raw,
        "token_type": "bearer",
        "expires_in": s.access_token_minutes * 60,
    }


async def rotate(session: AsyncSession, raw: str) -> tuple[RefreshToken, uuid.UUID]:
    """Validate and revoke a refresh token. Reusing a revoked token revokes its whole family
    (stolen-token detection). Returns (old token row, family id)."""
    row = await session.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == sha256_hex(raw)).with_for_update()
    )
    if row is None:
        raise Unauthorized("Invalid refresh token")
    now = utcnow()
    if row.revoked_at is not None:
        await session.execute(
            update(RefreshToken)
            .where(RefreshToken.family_id == row.family_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await session.commit()
        log.warning("refresh_token_reuse_detected", subject=str(row.subject_id))
        raise Unauthorized("Refresh token was already used; please sign in again")
    if row.expires_at < now:
        raise Unauthorized("Refresh token expired")
    row.revoked_at = now
    return row, row.family_id


async def revoke(session: AsyncSession, raw: str) -> None:
    row = await session.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == sha256_hex(raw))
    )
    if row is not None:
        await session.execute(
            update(RefreshToken)
            .where(RefreshToken.family_id == row.family_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=utcnow())
        )


async def create_otp(
    session: AsyncSession, channel: str, subject: str, purpose: str
) -> tuple[Otp, str]:
    """Create a one-time code. In demo mode the code is fixed and returned to the client
    (shown as a dev toast) instead of being sent by SMS."""
    s = get_settings()
    code = s.demo_otp if s.demo_mode else f"{secrets.randbelow(10**6):06d}"
    otp = Otp(
        channel=channel,
        subject=subject,
        purpose=purpose,
        code_hash=hash_secret(code),
        expires_at=utcnow() + timedelta(seconds=s.otp_ttl_seconds),
    )
    session.add(otp)
    await session.flush()
    log.info("otp_issued", channel=channel, purpose=purpose, otp_id=str(otp.id))
    return otp, code


class OtpError(AppError):
    code = "otp_invalid"


async def consume_otp(
    session: AsyncSession, otp_id: uuid.UUID, subject: str, purpose: str, code: str
) -> None:
    s = get_settings()
    otp = await session.get(Otp, otp_id, with_for_update=True)
    if otp is None or otp.subject != subject or otp.purpose != purpose:
        raise OtpError("OTP challenge not found")
    if otp.consumed_at is not None:
        raise OtpError("OTP already used")
    if otp.expires_at < utcnow():
        raise OtpError("OTP expired; request a new one")
    if otp.attempts >= s.otp_max_attempts:
        raise OtpError("Too many wrong OTP attempts; request a new one")
    if not verify_secret(code, otp.code_hash):
        otp.attempts += 1
        await session.commit()
        raise OtpError("Incorrect OTP")
    otp.consumed_at = utcnow()


def otp_response(otp: Otp, code: str) -> dict[str, object]:
    body: dict[str, object] = {
        "challenge_id": str(otp.id),
        "expires_at": otp.expires_at.isoformat(),
    }
    if get_settings().demo_mode:
        body["dev_otp"] = code
    return body
