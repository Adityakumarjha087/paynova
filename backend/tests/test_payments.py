from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import update

from app.db import get_sessionmaker
from app.ledger.service import check_invariants
from app.models import Account, AccountStatus

from .conftest import PIN, age_device, balance_of, make_user, pay


async def invariants() -> dict[str, int]:
    async with get_sessionmaker()() as s:
        return await check_invariants(s)


async def set_status(account_id: str, status: AccountStatus) -> None:
    async with get_sessionmaker()() as s:
        await s.execute(
            update(Account).where(Account.id == uuid.UUID(account_id)).values(status=status)
        )
        await s.commit()


async def test_pay_vpa_success_moves_money_and_records_timeline(client: AsyncClient) -> None:
    a = await make_user(client, "Payer Person", bank_code="AURB", balance=10_000_00)
    b = await make_user(client, "Payee Person", bank_code="MERB", balance=0)
    r = await client.post("/api/psp/resolve", headers=a.headers, json={"type": "vpa", "vpa": b.vpa})
    assert r.json()["name"] == "Payee Person" and r.json()["risk"]["level"] in {"low", "medium"}
    r = await pay(client, a, b.vpa, "250.50", key="k1")
    assert r.status_code == 201, r.text
    t = r.json()
    assert t["status"] == "SUCCESS" and t["amount_paise"] == 25050 and len(t["utr"]) == 12
    assert [e["status"] for e in t["events"]] == ["INITIATED", "DEBITED", "CREDITED", "SUCCESS"]
    assert t["payer_bank"] == "AURB" and t["payee_bank"] == "MERB" and t["direction"] == "debit"
    assert await balance_of(a.account.id) == 10_000_00 - 25050
    assert await balance_of(b.account.id) == 25050
    # Recipient sees the credit and a notification.
    hist = (await client.get("/api/psp/transactions", headers=b.headers)).json()
    assert hist["items"][0]["utr"] == t["utr"] and hist["items"][0]["direction"] == "credit"
    notes = (await client.get("/api/psp/notifications", headers=b.headers)).json()
    assert notes["unread"] == 1 and "Received" in notes["items"][0]["title"]
    assert (await client.post("/api/psp/notifications/read", headers=b.headers)).status_code == 200
    assert (await client.get("/api/psp/notifications", headers=b.headers)).json()["unread"] == 0
    assert await invariants() == {
        "sum_of_all_lines": 0,
        "unbalanced_entries": 0,
        "balance_drift_accounts": 0,
        "negative_customer_accounts": 0,
    }


async def test_pay_by_mobile_and_by_account_ifsc(client: AsyncClient) -> None:
    a = await make_user(client, "Payer M", balance=10_000_00)
    b = await make_user(client, "Payee M", bank_code="KAVB", balance=0)
    r = await client.post(
        "/api/psp/payments",
        headers=a.headers,
        json={
            "payee": {"type": "mobile", "mobile": b.mobile},
            "amount": 10,
            "linked_account_id": a.linked_id,
            "pin": PIN,
        },
    )
    assert r.json()["status"] == "SUCCESS" and r.json()["payee_vpa"] == b.vpa
    r = await client.post(
        "/api/psp/resolve",
        headers=a.headers,
        json={
            "type": "account",
            "account_number": b.account.account_number,
            "ifsc": b.account.ifsc.lower(),
        },
    )
    assert r.json()["name"] == "Payee M" and r.json()["masked_account"].startswith("XXXX")
    r = await client.post(
        "/api/psp/payments",
        headers=a.headers,
        json={
            "payee": {
                "type": "account",
                "account_number": b.account.account_number,
                "ifsc": b.account.ifsc,
            },
            "amount": "5.25",
            "pin": PIN,
        },
    )  # no linked id -> primary account
    assert r.json()["status"] == "SUCCESS"
    assert await balance_of(b.account.id) == 1525


async def test_unknown_payee_and_invalid_ifsc(client: AsyncClient) -> None:
    a = await make_user(client, "Payer U")
    r = await client.post(
        "/api/psp/resolve", headers=a.headers, json={"type": "vpa", "vpa": "ghost@paynova"}
    )
    assert r.status_code == 404 and r.json()["error"]["code"] == "ZH"
    r = await client.post(
        "/api/psp/resolve", headers=a.headers, json={"type": "vpa", "vpa": "not a vpa"}
    )
    assert r.status_code == 422
    r = await client.post(
        "/api/psp/resolve",
        headers=a.headers,
        json={"type": "account", "account_number": "123456789", "ifsc": "BAD"},
    )
    assert r.status_code == 422
    r = await client.post(
        "/api/psp/resolve",
        headers=a.headers,
        json={"type": "account", "account_number": "123456789", "ifsc": "AURB0000999"},
    )
    assert r.json()["error"]["code"] == "ZH"
    r = await client.post("/api/psp/resolve", headers=a.headers, json={"type": "vpa"})
    assert r.status_code == 400
    r = await client.post(
        "/api/psp/resolve", headers=a.headers, json={"type": "mobile", "mobile": "9123456780"}
    )
    assert r.json()["error"]["code"] == "ZH"


async def test_idempotent_retry_returns_same_transaction(client: AsyncClient) -> None:
    a = await make_user(client, "Retry Payer", balance=10_000_00)
    b = await make_user(client, "Retry Payee", balance=0)
    first = (await pay(client, a, b.vpa, "100", key="same-key-1")).json()
    second = (await pay(client, a, b.vpa, "100", key="same-key-1")).json()
    assert first["id"] == second["id"] and first["utr"] == second["utr"]
    assert await balance_of(b.account.id) == 100_00
    conflict = await pay(client, a, b.vpa, "101", key="same-key-1")
    assert conflict.status_code == 409 and conflict.json()["error"]["code"] == "U66"


async def test_insufficient_funds_records_failed_txn(client: AsyncClient) -> None:
    a = await make_user(client, "Poor Payer", balance=50_00)
    b = await make_user(client, "Rich Payee", balance=0)
    t = (await pay(client, a, b.vpa, "50.01")).json()
    assert t["status"] == "FAILED" and t["failure_code"] == "U30"
    assert await balance_of(a.account.id) == 50_00
    notes = (await client.get("/api/psp/notifications", headers=a.headers)).json()
    assert "failed" in notes["items"][0]["title"]


async def test_amount_validation(client: AsyncClient) -> None:
    a = await make_user(client, "Validator")
    b = await make_user(client, "Validatee")
    for amount in ["0", "-5", "10.123", "abc", "NaN", "Infinity", True, ""]:
        r = await pay(client, a, b.vpa, amount)  # type: ignore[arg-type]
        assert r.status_code == 422, amount


async def test_per_txn_daily_and_count_limits(client: AsyncClient, settings) -> None:  # type: ignore[no-untyped-def]
    settings(per_txn_limit_paise=1000_00, daily_limit_paise=1500_00, daily_txn_count_limit=3)
    a = await make_user(client, "Limit Payer", balance=100_000_00)
    b = await make_user(client, "Limit Payee", balance=0)
    assert (await pay(client, a, b.vpa, "1000.01")).json()["failure_code"] == "Z8"
    assert (await pay(client, a, b.vpa, "1000")).json()["status"] == "SUCCESS"
    assert (await pay(client, a, b.vpa, "600")).json()["failure_code"] == "Z7"
    assert (await pay(client, a, b.vpa, "100")).json()["status"] == "SUCCESS"
    assert (await pay(client, a, b.vpa, "100")).json()["status"] == "SUCCESS"
    t = (await pay(client, a, b.vpa, "1")).json()
    assert t["failure_code"] == "Z7" and "number" in t["failure_reason"]
    limits = (await client.get("/api/psp/limits", headers=a.headers)).json()
    assert limits["daily_used_paise"] == 1200_00 and limits["daily_txn_count"] == 3


async def test_account_daily_limit_set_by_bank(client: AsyncClient) -> None:
    a = await make_user(client, "Bank Limited", balance=100_000_00)
    b = await make_user(client, "Bank Limited Payee", balance=0)
    async with get_sessionmaker()() as s:
        await s.execute(
            update(Account)
            .where(Account.id == uuid.UUID(a.account.id))
            .values(daily_limit_paise=500_00)
        )
        await s.commit()
    assert (await pay(client, a, b.vpa, "400")).json()["status"] == "SUCCESS"
    t = (await pay(client, a, b.vpa, "200")).json()
    assert t["failure_code"] == "Z7" and "bank" in t["failure_reason"]


async def test_new_device_cooling_limit(client: AsyncClient, settings) -> None:  # type: ignore[no-untyped-def]
    settings(new_device_limit_paise=1000_00)
    a = await make_user(client, "Fresh Device", balance=100_000_00, settle_device=False)
    b = await make_user(client, "Fresh Payee", balance=0)
    assert (await pay(client, a, b.vpa, "900")).json()["status"] == "SUCCESS"
    assert (await pay(client, a, b.vpa, "200")).json()["failure_code"] == "ZX"
    await age_device(a.mobile)
    assert (await pay(client, a, b.vpa, "200")).json()["status"] == "SUCCESS"


async def test_velocity_check(client: AsyncClient, settings) -> None:  # type: ignore[no-untyped-def]
    settings(velocity_max_txns=3)
    a = await make_user(client, "Fast Payer", balance=100_000_00)
    b = await make_user(client, "Fast Payee", balance=0)
    for _ in range(3):
        assert (await pay(client, a, b.vpa, "1")).json()["status"] == "SUCCESS"
    assert (await pay(client, a, b.vpa, "1")).json()["failure_code"] == "ZA"


async def test_credit_failure_reverses_debit(client: AsyncClient) -> None:
    a = await make_user(client, "Reversal Payer", balance=10_000_00)
    b = await make_user(client, "Frozen Payee", bank_code="KAVB", balance=0)
    await set_status(b.account.id, AccountStatus.frozen)
    t = (await pay(client, a, b.vpa, "300")).json()
    assert t["status"] == "REVERSED" and t["failure_code"] == "U12"
    assert [e["status"] for e in t["events"]] == ["INITIATED", "DEBITED", "REVERSED", "REVERSED"]
    assert await balance_of(a.account.id) == 10_000_00
    assert await balance_of(b.account.id) == 0
    assert (await invariants())["unbalanced_entries"] == 0


async def test_credit_failure_when_payee_disables_upi(client: AsyncClient) -> None:
    a = await make_user(client, "UPI Payer", balance=10_000_00)
    b = await make_user(client, "UPI Off", balance=0)
    async with get_sessionmaker()() as s:
        await s.execute(
            update(Account).where(Account.id == uuid.UUID(b.account.id)).values(upi_enabled=False)
        )
        await s.commit()
    t = (await pay(client, a, b.vpa, "10")).json()
    assert t["status"] == "REVERSED"


async def test_frozen_or_upi_disabled_payer(client: AsyncClient) -> None:
    a = await make_user(client, "Frozen Payer", balance=10_000_00)
    b = await make_user(client, "Any Payee", balance=0)
    await set_status(a.account.id, AccountStatus.frozen)
    assert (await pay(client, a, b.vpa, "10")).json()["failure_code"] == "YE"
    await set_status(a.account.id, AccountStatus.active)
    async with get_sessionmaker()() as s:
        await s.execute(
            update(Account).where(Account.id == uuid.UUID(a.account.id)).values(upi_enabled=False)
        )
        await s.commit()
    assert (await pay(client, a, b.vpa, "10")).json()["failure_code"] == "XH"


async def test_wrong_pin_blocks_payment_without_txn(client: AsyncClient) -> None:
    a = await make_user(client, "Wrong Pin", balance=10_000_00)
    b = await make_user(client, "Wrong Pin Payee", balance=0)
    r = await pay(client, a, b.vpa, "10", pin="0000")
    assert r.status_code == 400 and r.json()["error"]["code"] == "ZM"
    assert (await client.get("/api/psp/transactions", headers=a.headers)).json()["total"] == 0


async def test_block_payee_and_self_payment(client: AsyncClient) -> None:
    a = await make_user(client, "Blocker", balance=10_000_00)
    b = await make_user(client, "Blocked", balance=0)
    assert (
        await client.post("/api/psp/blocked", headers=a.headers, json={"vpa": b.vpa})
    ).status_code == 201
    assert (await client.get("/api/psp/blocked", headers=a.headers)).json() == [b.vpa]
    r = await pay(client, a, b.vpa, "10")
    assert r.json()["error"]["code"] == "B1"
    res = (
        await client.post("/api/psp/resolve", headers=a.headers, json={"type": "vpa", "vpa": b.vpa})
    ).json()
    assert res["blocked"] is True
    assert (await client.delete(f"/api/psp/blocked/{b.vpa}", headers=a.headers)).status_code == 204
    assert (await pay(client, a, b.vpa, "10")).json()["status"] == "SUCCESS"
    r = await pay(client, a, a.vpa, "10")
    assert r.status_code == 400 and "same" in r.json()["error"]["message"]


async def test_wallet_payments(client: AsyncClient) -> None:
    a = await make_user(client, "Wallet User", balance=10_000_00)
    b = await make_user(client, "Wallet Payee", balance=0)
    body = {"payee": {"type": "vpa", "vpa": b.vpa}, "amount": "100", "source": "wallet"}
    t = (await client.post("/api/psp/payments", headers=a.headers, json=body)).json()
    assert t["status"] == "FAILED" and t["failure_code"] == "U30"  # empty wallet
    body["amount"] = "2500"
    r = await client.post("/api/psp/payments", headers=a.headers, json=body)
    assert r.json()["error"]["code"] == "Z8"
    w = (await client.get("/api/psp/wallet", headers=a.headers)).json()
    assert w["balance_paise"] == 0 and w["gateway_provider"] == "demo"


async def test_history_filters_detail_contacts_and_receipt(client: AsyncClient) -> None:
    a = await make_user(client, "History Payer", balance=10_000_00)
    b = await make_user(client, "Coffee Shop", balance=0)
    c = await make_user(client, "Cab Driver", balance=0)
    t1 = (await pay(client, a, b.vpa, "120", note="Coffee")).json()
    await pay(client, a, c.vpa, "300", note="Cab fare")
    await pay(client, a, c.vpa, "999999", note="too much")
    h = a.headers
    assert (await client.get("/api/psp/transactions", headers=h)).json()["total"] == 3
    assert (await client.get("/api/psp/transactions", params={"q": "coffee"}, headers=h)).json()[
        "total"
    ] == 1
    assert (
        await client.get("/api/psp/transactions", params={"status": "failed"}, headers=h)
    ).json()["total"] == 1
    assert (
        await client.get("/api/psp/transactions", params={"direction": "credit"}, headers=h)
    ).json()["total"] == 0
    assert (
        await client.get("/api/psp/transactions", params={"category": "travel"}, headers=h)
    ).json()["total"] == 1
    assert (await client.get("/api/psp/transactions", params={"q": t1["utr"]}, headers=h)).json()[
        "total"
    ] == 1
    assert (
        await client.get(
            "/api/psp/transactions",
            params={"start": "2000-01-01T00:00:00Z", "end": "2001-01-01T00:00:00Z"},
            headers=h,
        )
    ).json()["total"] == 0
    d = (await client.get(f"/api/psp/transactions/{t1['id']}", headers=h)).json()
    assert (
        d["utr"] == t1["utr"]
        and d["category"] == "food"
        and len(d["events"]) == 4
        and d["dispute"] is None
    )
    contacts = (await client.get("/api/psp/contacts", headers=h)).json()
    assert {x["vpa"] for x in contacts} == {b.vpa, c.vpa}


async def test_risk_assessment_flags(client: AsyncClient) -> None:
    a = await make_user(client, "Risky Payer", balance=100_000_00)
    b = await make_user(client, "New Payee", balance=0)
    r = (
        await client.post(
            "/api/psp/resolve",
            params={"amount": "60000"},
            headers=a.headers,
            json={"type": "vpa", "vpa": b.vpa},
        )
    ).json()
    assert r["risk"]["level"] == "high" and len(r["risk"]["reasons"]) == 3
    r = (
        await client.post(
            "/api/psp/resolve",
            params={"amount": "bogus"},
            headers=a.headers,
            json={"type": "vpa", "vpa": b.vpa},
        )
    ).json()
    assert r["risk"]["score"] == 40


async def test_payee_without_linked_account_cannot_receive(client: AsyncClient) -> None:
    from .conftest import login_psp, random_mobile

    a = await make_user(client, "Sender", balance=1000_00)
    mobile = random_mobile()
    tokens = await login_psp(client, mobile)
    h = {"Authorization": f"Bearer {tokens['access_token']}"}
    await client.patch("/api/psp/me", json={"full_name": "No Bank", "handle": "nobank"}, headers=h)
    r = await pay(client, a, "nobank@paynova", "1")
    assert r.json()["error"]["code"] == "ZH"


@pytest.mark.parametrize("mode", ["missing_pin"])
async def test_pay_requires_link(client: AsyncClient, mode: str) -> None:
    from .conftest import login_psp, random_mobile

    b = await make_user(client, "Receiver")
    tokens = await login_psp(client, random_mobile())
    h = {"Authorization": f"Bearer {tokens['access_token']}"}
    r = await client.post(
        "/api/psp/payments",
        headers=h,
        json={"payee": {"type": "vpa", "vpa": b.vpa}, "amount": 1, "pin": PIN},
    )
    assert r.status_code == 400 and "Link a bank" in r.json()["error"]["message"]
