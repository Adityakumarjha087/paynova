from __future__ import annotations

from httpx import AsyncClient
from sqlalchemy import func, select

from app.db import get_sessionmaker
from app.ledger.service import check_invariants
from app.models import Bank, CollectRequest, Dispute, Transaction
from app.seed import seed

from .conftest import _truncate


async def test_seed_is_complete_balanced_and_idempotent(client: AsyncClient) -> None:
    await _truncate()
    async with get_sessionmaker()() as s:
        assert await seed(s) is True
    async with get_sessionmaker()() as s:
        assert await seed(s) is False
        assert (
            await s.scalar(
                select(func.count()).select_from(Bank).where(Bank.is_internal.is_(False))
            )
            == 3
        )
        assert (await s.scalar(select(func.count()).select_from(Transaction))) >= 300
        assert (
            await s.scalar(
                select(func.count())
                .select_from(CollectRequest)
                .where(CollectRequest.status == "PENDING")
            )
            == 3
        )
        assert await s.scalar(select(func.count()).select_from(Dispute)) == 1
        inv = await check_invariants(s)
    assert inv == {
        "sum_of_all_lines": 0,
        "unbalanced_entries": 0,
        "balance_drift_accounts": 0,
        "negative_customer_accounts": 0,
    }
    # Demo logins documented in the README work.
    from .conftest import login_psp

    tokens = await login_psp(client, "9876500001", device="seed-device-9876500001")
    me = (
        await client.get(
            "/api/psp/me", headers={"Authorization": f"Bearer {tokens['access_token']}"}
        )
    ).json()
    assert me["full_name"] == "Riya Sharma" and len(me["linked_accounts"]) == 2
    r = await client.post(
        "/api/bank/AURB/auth/login", json={"customer_id": "AURB100001", "password": "Demo@1234"}
    )
    assert r.status_code == 200
    r = await client.post(
        "/api/staff/auth/login", json={"email": "ops@paynova.demo", "password": "Admin@1234"}
    )
    assert r.status_code == 200
    store = await client.post("/api/demo-store/orders", json={"product_id": "kaveri-mug"})
    assert store.status_code == 201
