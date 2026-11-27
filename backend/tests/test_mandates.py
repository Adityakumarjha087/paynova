from __future__ import annotations

from datetime import timedelta

from httpx import AsyncClient
from sqlalchemy import select, update

from app.db import get_sessionmaker
from app.models import Mandate, utcnow
from app.psp.service import run_due_mandates

from .conftest import PIN, balance_of, make_user


async def test_autopay_mandate_lifecycle(client: AsyncClient) -> None:
    payer = await make_user(client, "Subscriber", balance=5000_00)
    merchant = await make_user(client, "Streamer", balance=0)
    body = {
        "linked_account_id": payer.linked_id,
        "pin": PIN,
        "payee_vpa": merchant.vpa,
        "amount": "199",
        "frequency": "monthly",
        "note": "Music subscription",
    }
    r = await client.post("/api/psp/mandates", headers=payer.headers, json={**body, "pin": "0000"})
    assert r.json()["error"]["code"] == "ZM"
    m = (await client.post("/api/psp/mandates", headers=payer.headers, json=body)).json()
    assert m["status"] == "ACTIVE"
    async with get_sessionmaker()() as s:
        assert await run_due_mandates(s) == 1
    assert await balance_of(merchant.account.id) == 199_00
    async with get_sessionmaker()() as s:
        assert await run_due_mandates(s) == 0  # next run is a month away
        row = await s.scalar(select(Mandate))
        assert row is not None and row.runs == 1 and row.last_status == "SUCCESS"
        assert row.next_run_at > utcnow() + timedelta(days=29)
    lst = (await client.get("/api/psp/mandates", headers=payer.headers)).json()
    assert lst[0]["runs"] == 1
    assert (await client.post(f"/api/psp/mandates/{m['id']}/pause", headers=payer.headers)).json()[
        "status"
    ] == "PAUSED"
    assert (
        await client.post(f"/api/psp/mandates/{m['id']}/pause", headers=payer.headers)
    ).status_code == 400
    async with get_sessionmaker()() as s:
        await s.execute(update(Mandate).values(next_run_at=utcnow() - timedelta(minutes=1)))
        await s.commit()
        assert await run_due_mandates(s) == 0  # paused
    assert (await client.post(f"/api/psp/mandates/{m['id']}/resume", headers=payer.headers)).json()[
        "status"
    ] == "ACTIVE"
    assert (await client.post(f"/api/psp/mandates/{m['id']}/revoke", headers=payer.headers)).json()[
        "status"
    ] == "REVOKED"
    assert (
        await client.post(f"/api/psp/mandates/{m['id']}/resume", headers=payer.headers)
    ).status_code == 400
    assert (
        await client.post(f"/api/psp/mandates/{m['id']}/explode", headers=payer.headers)
    ).status_code == 404


async def test_mandate_failure_is_recorded(client: AsyncClient) -> None:
    payer = await make_user(client, "Broke Subscriber", balance=10_00)
    merchant = await make_user(client, "Gym", balance=0)
    await client.post(
        "/api/psp/mandates",
        headers=payer.headers,
        json={
            "linked_account_id": payer.linked_id,
            "pin": PIN,
            "payee_vpa": merchant.vpa,
            "amount": "500",
            "frequency": "weekly",
        },
    )
    async with get_sessionmaker()() as s:
        await run_due_mandates(s)
        row = await s.scalar(select(Mandate))
        assert row is not None and row.last_status == "FAILED"


async def test_mandate_validation(client: AsyncClient) -> None:
    payer = await make_user(client, "Validating Subscriber")
    other = await make_user(client, "Other Party")
    base = {
        "linked_account_id": payer.linked_id,
        "pin": PIN,
        "payee_vpa": other.vpa,
        "frequency": "daily",
    }
    assert (
        await client.post(
            "/api/psp/mandates", headers=payer.headers, json={**base, "amount": "20000"}
        )
    ).json()["error"]["code"] == "Z8"
    assert (
        await client.post(
            "/api/psp/mandates",
            headers=payer.headers,
            json={**base, "amount": "1", "payee_vpa": payer.vpa},
        )
    ).status_code == 400
    assert (
        await client.post(
            "/api/psp/mandates",
            headers=payer.headers,
            json={**base, "amount": "1", "frequency": "hourly"},
        )
    ).status_code == 422
    m = (
        await client.post("/api/psp/mandates", headers=payer.headers, json={**base, "amount": "1"})
    ).json()
    assert (
        await client.post(f"/api/psp/mandates/{m['id']}/pause", headers=other.headers)
    ).status_code == 404
    # Removing the bank account removes the mandates debiting it.
    await client.delete(f"/api/psp/linked-accounts/{payer.linked_id}", headers=payer.headers)
    assert (await client.get("/api/psp/mandates", headers=payer.headers)).json() == []
