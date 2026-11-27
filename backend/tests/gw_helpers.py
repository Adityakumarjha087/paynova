from __future__ import annotations

import base64
from typing import Any

from httpx import AsyncClient

from app.db import get_sessionmaker
from app.gateway.service import create_key
from app.models import PspUser

from .conftest import User, make_user


async def make_merchant(
    client: AsyncClient, name: str = "Test Merchant", bank_code: str = "MERB"
) -> tuple[User, str, str]:
    m = await make_user(client, name, bank_code=bank_code, balance=0)
    async with get_sessionmaker()() as s:
        from sqlalchemy import select

        user = await s.scalar(select(PspUser).where(PspUser.mobile == m.mobile))
        assert user is not None
        user.is_merchant = True
        user.merchant_category = "shopping"
        key, secret = await create_key(s, user)
        await s.commit()
        return m, key.key_id, secret


def basic(key_id: str, secret: str) -> dict[str, str]:
    token = base64.b64encode(f"{key_id}:{secret}".encode()).decode()
    return {"Authorization": f"Basic {token}"}


async def new_order(
    client: AsyncClient, key_id: str, secret: str, amount: int = 50000, **extra: Any
) -> dict[str, Any]:
    r = await client.post(
        "/gateway/v1/orders",
        headers=basic(key_id, secret),
        json={"amount": amount, "currency": "INR", "receipt": "rcpt-1", **extra},
    )
    assert r.status_code == 200, r.text
    return r.json()  # type: ignore[no-any-return]
