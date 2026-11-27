from __future__ import annotations

from datetime import timedelta

from httpx import AsyncClient
from sqlalchemy import update

from app.db import get_sessionmaker
from app.models import CollectRequest, utcnow
from app.scheduler import run_once

from .conftest import PIN, balance_of, make_user


async def test_collect_request_approve_flow(client: AsyncClient) -> None:
    requester = await make_user(client, "Requester", balance=0)
    payer = await make_user(client, "Payer C", balance=5000_00)
    r = await client.post(
        "/api/psp/collect",
        headers=requester.headers,
        json={"payer_vpa": payer.vpa, "amount": "450", "note": "Movie tickets"},
    )
    assert r.status_code == 201
    cid = r.json()["id"]
    incoming = (await client.get("/api/psp/collect", headers=payer.headers)).json()["incoming"]
    assert incoming[0]["id"] == cid and incoming[0]["status"] == "PENDING"
    notes = (await client.get("/api/psp/notifications", headers=payer.headers)).json()
    assert "requested" in notes["items"][0]["title"]
    # Wrong PIN does not approve.
    bad = await client.post(
        f"/api/psp/collect/{cid}/approve",
        headers=payer.headers,
        json={"linked_account_id": payer.linked_id, "pin": "0000"},
    )
    assert bad.json()["error"]["code"] == "ZM"
    t = (
        await client.post(
            f"/api/psp/collect/{cid}/approve",
            headers=payer.headers,
            json={"linked_account_id": payer.linked_id, "pin": PIN},
        )
    ).json()
    assert t["status"] == "SUCCESS" and t["type"] == "COLLECT"
    assert await balance_of(requester.account.id) == 450_00
    # Approving again is idempotent; declining afterwards is refused.
    again = (
        await client.post(
            f"/api/psp/collect/{cid}/approve",
            headers=payer.headers,
            json={"linked_account_id": payer.linked_id, "pin": PIN},
        )
    ).json()
    assert again["id"] == t["id"]
    assert (
        await client.post(f"/api/psp/collect/{cid}/decline", headers=payer.headers)
    ).status_code == 409
    out = (await client.get("/api/psp/collect", headers=requester.headers)).json()["outgoing"]
    assert out[0]["status"] == "APPROVED"


async def test_collect_decline_and_requester_cannot_approve(client: AsyncClient) -> None:
    requester = await make_user(client, "Req D")
    payer = await make_user(client, "Payer D")
    cid = (
        await client.post(
            "/api/psp/collect",
            headers=requester.headers,
            json={"payer_vpa": payer.vpa, "amount": 10},
        )
    ).json()["id"]
    r = await client.post(
        f"/api/psp/collect/{cid}/approve",
        headers=requester.headers,
        json={"linked_account_id": requester.linked_id, "pin": PIN},
    )
    assert r.status_code == 404
    assert (await client.post(f"/api/psp/collect/{cid}/decline", headers=payer.headers)).json() == {
        "status": "DECLINED"
    }
    r = await client.post(
        f"/api/psp/collect/{cid}/approve",
        headers=payer.headers,
        json={"linked_account_id": payer.linked_id, "pin": PIN},
    )
    assert r.status_code == 409
    notes = (await client.get("/api/psp/notifications", headers=requester.headers)).json()
    assert "declined" in notes["items"][0]["title"]


async def test_collect_expiry(client: AsyncClient) -> None:
    requester = await make_user(client, "Req E")
    payer = await make_user(client, "Payer E")
    c1 = (
        await client.post(
            "/api/psp/collect",
            headers=requester.headers,
            json={"payer_vpa": payer.vpa, "amount": 10},
        )
    ).json()["id"]
    c2 = (
        await client.post(
            "/api/psp/collect",
            headers=requester.headers,
            json={"payer_vpa": payer.vpa, "amount": 20},
        )
    ).json()["id"]
    async with get_sessionmaker()() as s:
        await s.execute(update(CollectRequest).values(expires_at=utcnow() - timedelta(minutes=1)))
        await s.commit()
    # Lazily expired on approve...
    r = await client.post(
        f"/api/psp/collect/{c1}/approve",
        headers=payer.headers,
        json={"linked_account_id": payer.linked_id, "pin": PIN},
    )
    assert r.status_code == 410 and r.json()["error"]["code"] == "U69"
    # ...and swept by the scheduler.
    result = await run_once()
    assert result["collects_expired"] == 1
    lst = (await client.get("/api/psp/collect", headers=payer.headers)).json()["incoming"]
    assert {c["id"]: c["status"] for c in lst} == {c1: "EXPIRED", c2: "EXPIRED"}


async def test_collect_validation(client: AsyncClient) -> None:
    u = await make_user(client, "Self Req")
    r = await client.post(
        "/api/psp/collect", headers=u.headers, json={"payer_vpa": u.vpa, "amount": 10}
    )
    assert r.status_code == 400
    other = await make_user(client, "Other Req")
    await client.post("/api/psp/blocked", headers=other.headers, json={"vpa": u.vpa})
    r = await client.post(
        "/api/psp/collect", headers=u.headers, json={"payer_vpa": other.vpa, "amount": 10}
    )
    assert r.json()["error"]["code"] == "B1"
    r = await client.post(
        "/api/psp/collect", headers=u.headers, json={"payer_vpa": other.vpa, "amount": "200000"}
    )
    assert r.json()["error"]["code"] == "Z8"


async def test_split_bill_creates_collects_that_add_up(client: AsyncClient) -> None:
    me = await make_user(client, "Splitter")
    f1 = await make_user(client, "Friend One")
    f2 = await make_user(client, "Friend Two")
    r = await client.post(
        "/api/psp/split",
        headers=me.headers,
        json={"total": "1000", "note": "Dinner", "vpas": [f1.vpa, f2.vpa, f1.vpa]},
    )
    body = r.json()
    assert r.status_code == 201 and len(body["requests"]) == 2
    assert body["share_paise"] == 33333
    assert sum(x["amount_paise"] for x in body["requests"]) + body["share_paise"] == 1000_00
    r = await client.post(
        "/api/psp/split", headers=me.headers, json={"total": "1", "vpas": [f1.vpa]}
    )
    assert r.status_code == 400
