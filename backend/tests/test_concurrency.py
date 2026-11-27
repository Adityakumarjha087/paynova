"""Race tests against real Postgres row locks."""

from __future__ import annotations

import asyncio
import uuid

from httpx import AsyncClient
from sqlalchemy import func, select

from app.db import get_sessionmaker
from app.ledger.service import check_invariants
from app.models import Transaction, TxnStatus
from app.switch import service as switch
from app.switch.service import Party, PaymentRequest

from .conftest import balance_of, make_bank_account, make_user, pay


async def test_twenty_parallel_debits_never_overdraw(client: AsyncClient, settings) -> None:  # type: ignore[no-untyped-def]
    settings(velocity_max_txns=100, daily_txn_count_limit=100)
    a = await make_user(client, "Race Payer", balance=1000_00)  # enough for exactly 10 x Rs 100
    payees = [await make_user(client, f"Race Payee {i}", balance=0) for i in range(4)]
    results = await asyncio.gather(
        *[pay(client, a, payees[i % 4].vpa, "100", key=f"race-{i}") for i in range(20)]
    )
    statuses = [r.json()["status"] for r in results]
    assert statuses.count("SUCCESS") == 10
    assert statuses.count("FAILED") == 10
    assert all(r.json()["failure_code"] == "U30" for r in results if r.json()["status"] == "FAILED")
    assert await balance_of(a.account.id) == 0
    assert sum([await balance_of(p.account.id) for p in payees]) == 1000_00
    async with get_sessionmaker()() as s:
        inv = await check_invariants(s)
    assert inv["negative_customer_accounts"] == 0 and inv["balance_drift_accounts"] == 0
    assert inv["sum_of_all_lines"] == 0


async def test_parallel_requests_with_same_idempotency_key_create_one_txn(
    client: AsyncClient,
) -> None:
    a = await make_user(client, "Dup Payer", balance=1000_00)
    b = await make_user(client, "Dup Payee", balance=0)
    results = await asyncio.gather(*[pay(client, a, b.vpa, "10", key="dup-key") for _ in range(8)])
    ids = {r.json()["id"] for r in results}
    assert len(ids) == 1
    assert await balance_of(b.account.id) == 10_00
    async with get_sessionmaker()() as s:
        n = await s.scalar(
            select(func.count())
            .select_from(Transaction)
            .where(Transaction.payer_user_id.is_not(None))
        )
    assert n == 1


async def test_parallel_cross_transfers_do_not_deadlock() -> None:
    """A->B and B->A concurrently: sorted lock order means no deadlock, totals preserved."""
    a = await make_bank_account("9100000001", "Cross A", "AURB", 1000_00)
    b = await make_bank_account("9100000002", "Cross B", "MERB", 1000_00)

    def req(src: str, dst: str, src_bank: str, dst_bank: str) -> PaymentRequest:
        return PaymentRequest(
            payer=Party(uuid.UUID(src), "x", src_bank),
            payee=Party(uuid.UUID(dst), "y", dst_bank),
            amount_paise=1_00,
            channel="netbanking",
            enforce_user_limits=False,
        )

    jobs = []
    for i in range(30):
        jobs.append(
            switch.execute(
                req(a.id, b.id, "AURB", "MERB") if i % 2 else req(b.id, a.id, "MERB", "AURB")
            )
        )
    txns = await asyncio.gather(*jobs)
    assert all(t.status == TxnStatus.success for t in txns)
    assert await balance_of(a.id) + await balance_of(b.id) == 2000_00
