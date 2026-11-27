"""Hashing (argon2 for passwords, PINs and OTPs), JWT access tokens, opaque refresh tokens."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.config import get_settings

# Lighter parameters than the library default keep PIN checks ~10ms while staying memory-hard.
_hasher = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1)

VPA_RE = re.compile(r"^[a-z0-9][a-z0-9.\-_]{1,48}[a-z0-9]@[a-z][a-z0-9]{1,30}$")
HANDLE_RE = re.compile(r"^[a-z0-9][a-z0-9.\-_]{1,48}[a-z0-9]$")
MOBILE_RE = re.compile(r"^[6-9]\d{9}$")
IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")
PIN_RE = re.compile(r"^(\d{4}|\d{6})$")


def hash_secret(value: str) -> str:
    return _hasher.hash(value)


def verify_secret(value: str, hashed: str) -> bool:
    try:
        return _hasher.verify(hashed, value)
    except (VerificationError, InvalidHashError):
        return False


@dataclass(frozen=True)
class TokenClaims:
    subject_id: uuid.UUID
    kind: str  # psp / bank / staff
    role: str
    bank: str | None = None


def create_access_token(claims: TokenClaims) -> str:
    s = get_settings()
    now = datetime.now(UTC)
    payload = {
        "sub": str(claims.subject_id),
        "kind": claims.kind,
        "role": claims.role,
        "bank": claims.bank,
        "type": "access",
        "iat": now,
        "exp": now + timedelta(minutes=s.access_token_minutes),
        "jti": uuid.uuid4().hex,
    }
    return jwt.encode(payload, s.jwt_secret, algorithm=s.jwt_algorithm)


def create_stream_ticket(user_id: uuid.UUID) -> str:
    """Short-lived token for EventSource (which cannot send an Authorization header)."""
    s = get_settings()
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "type": "stream",
        "iat": now,
        "exp": now + timedelta(seconds=60),
    }
    return jwt.encode(payload, s.jwt_secret, algorithm=s.jwt_algorithm)


def decode_token(token: str, expected_type: str = "access") -> dict[str, object]:
    """Raises jwt.PyJWTError on any problem."""
    s = get_settings()
    payload: dict[str, object] = jwt.decode(token, s.jwt_secret, algorithms=[s.jwt_algorithm])
    if payload.get("type") != expected_type:
        raise jwt.InvalidTokenError("wrong token type")
    return payload


def new_refresh_token() -> tuple[str, str]:
    raw = secrets.token_urlsafe(48)
    return raw, sha256_hex(raw)


def sha256_hex(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def hmac_sha256_hex(secret: str, message: str | bytes) -> str:
    data = message.encode() if isinstance(message, str) else message
    return hmac.new(secret.encode(), data, hashlib.sha256).hexdigest()


def constant_time_eq(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


def parse_amount_to_paise(value: str | int | float | Decimal) -> int:
    """'123.45' -> 12345. Rejects <= 0, NaN and more than 2 decimal places."""
    try:
        d = Decimal(str(value).strip())
    except (InvalidOperation, ValueError) as e:
        raise ValueError("amount must be a number") from e
    if not d.is_finite():
        raise ValueError("amount must be a finite number")
    if d <= 0:
        raise ValueError("amount must be greater than zero")
    exponent = d.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -2:
        raise ValueError("amount can have at most 2 decimal places")
    paise = int(d * 100)
    if paise > 10**12:
        raise ValueError("amount is too large")
    return paise


def mask_account(number: str) -> str:
    return "XXXX" + number[-4:]


def mask_name(name: str) -> str:
    return name
