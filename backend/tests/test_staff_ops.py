from __future__ import annotations

from httpx import AsyncClient

from app.models import Role

from .conftest import balance_of, make_bank_account, make_user, pay, random_mobile, staff_headers


async def test_freeze_deposit_and_transactions(client: AsyncClient) -> None:
    u = await make_user(client, "Frozen By Staff", balance=1000_00)
    other = await make_user(client, "Receiver S", bank_code="MERB")
    h = await staff_headers(client, Role.bank_staff, "AURB")
    me = (await client.get("/api/staff/me", headers=h)).json()
    assert me["bank_code"] == "AURB" and me["role"] == "bank_staff"
    r = await client.post(f"/api/staff/accounts/{u.account.id}/freeze", headers=h)
    assert r.json()["status"] == "frozen"
    assert (await pay(client, u, other.vpa, "10")).json()["failure_code"] == "YE"
    assert (await client.post(f"/api/staff/accounts/{u.account.id}/unfreeze", headers=h)).json()[
        "status"
    ] == "active"
    assert (
        await client.post(f"/api/staff/accounts/{u.account.id}/thaw", headers=h)
    ).status_code == 404
    dep = await client.post(
        f"/api/staff/accounts/{u.account.id}/deposit",
        headers=h,
        json={"amount": "2500.50", "note": "Branch cash"},
    )
    assert dep.status_code == 201 and dep.json()["type"] == "DEPOSIT"
    assert await balance_of(u.account.id) == 1000_00 + 2500_50
    assert (
        await client.post(
            f"/api/staff/accounts/{u.account.id}/deposit", headers=h, json={"amount": "2000000"}
        )
    ).status_code == 400
    t = (await pay(client, u, other.vpa, "10")).json()
    txns = (await client.get("/api/staff/transactions", headers=h)).json()
    assert t["utr"] in {x["utr"] for x in txns}
    assert (
        len((await client.get("/api/staff/transactions", params={"q": t["utr"]}, headers=h)).json())
        == 1
    )
    assert (
        await client.get(
            "/api/staff/transactions", params={"status": "success", "type": "pay"}, headers=h
        )
    ).json()
    detail = (await client.get(f"/api/staff/customers/{u.account.customer_id}", headers=h)).json()
    assert detail["customer"]["mobile"] == u.mobile and len(detail["accounts"]) == 1
    found = (await client.get("/api/staff/customers", params={"q": "frozen by"}, headers=h)).json()
    assert len(found) == 1
    audit = (await client.get("/api/staff/audit", headers=h)).json()
    assert {"account.freeze", "account.deposit"} <= {a["action"] for a in audit}


async def test_open_new_customer(client: AsyncClient) -> None:
    h = await staff_headers(client, Role.bank_staff, "KAVB")
    mobile = random_mobile()
    r = await client.post(
        "/api/staff/customers",
        headers=h,
        json={"full_name": "New Customer", "mobile": mobile, "initial_deposit": "5000"},
    )
    assert r.status_code == 201
    body = r.json()
    assert body["customer"]["bank_code"] == "KAVB" and body["account"]["balance_paise"] == 5000_00
    login = await client.post(
        "/api/bank/KAVB/auth/login",
        json={
            "customer_id": body["customer"]["customer_id"],
            "password": body["temporary_password"],
        },
    )
    assert login.status_code == 200
    admin = await staff_headers(client, Role.platform_admin, None)
    r = await client.post(
        "/api/staff/customers",
        headers=admin,
        json={
            "full_name": "Admin Opened",
            "mobile": random_mobile(),
            "account_type": "current",
            "bank_code": "MERB",
        },
    )
    assert r.json()["customer"]["bank_code"] == "MERB" and r.json()["account"]["type"] == "current"


async def test_dispute_refund_by_chargeback_and_bank_fallback(client: AsyncClient) -> None:
    payer = await make_user(client, "Disputer", balance=1000_00)
    payee = await make_user(client, "Disputee", bank_code="MERB", balance=0)
    t1 = (await pay(client, payer, payee.vpa, "100")).json()
    t2 = (await pay(client, payer, payee.vpa, "200")).json()
    r = await client.post(
        f"/api/psp/transactions/{t1['id']}/dispute",
        headers=payer.headers,
        json={"reason": "not_received", "description": "never arrived"},
    )
    assert r.status_code == 201
    d1 = r.json()
    assert (
        await client.post(
            f"/api/psp/transactions/{t1['id']}/dispute",
            headers=payer.headers,
            json={"reason": "fraud"},
        )
    ).status_code == 409
    assert (
        await client.post(
            f"/api/psp/transactions/{t2['id']}/dispute",
            headers=payer.headers,
            json={"reason": "bogus"},
        )
    ).status_code == 400
    assert (
        await client.post(
            f"/api/psp/transactions/{t2['id']}/dispute",
            headers=payee.headers,
            json={"reason": "fraud"},
        )
    ).status_code == 403
    d2 = (
        await client.post(
            f"/api/psp/transactions/{t2['id']}/dispute",
            headers=payer.headers,
            json={"reason": "fraud"},
        )
    ).json()
    assert len((await client.get("/api/psp/disputes", headers=payer.headers)).json()) == 2
    assert (
        "not_received"
        in (await client.get("/api/psp/dispute-reasons", headers=payer.headers)).json()
    )

    mer = await staff_headers(client, Role.bank_staff, "MERB")
    assert (
        await client.post(
            f"/api/staff/disputes/{d1['id']}/resolve", headers=mer, json={"action": "refund"}
        )
    ).status_code == 403
    aur = await staff_headers(client, Role.bank_staff, "AURB")
    queue = (await client.get("/api/staff/disputes", params={"status": "open"}, headers=aur)).json()
    assert {q["id"] for q in queue} == {d1["id"], d2["id"]}
    r = await client.post(
        f"/api/staff/disputes/{d1['id']}/resolve",
        headers=aur,
        json={"action": "refund", "note": "Chargeback"},
    )
    assert r.json()["status"] == "RESOLVED_REFUND"
    assert await balance_of(payer.account.id) == 1000_00 - 200_00
    assert await balance_of(payee.account.id) == 200_00
    assert (
        await client.post(
            f"/api/staff/disputes/{d1['id']}/resolve", headers=aur, json={"action": "refund"}
        )
    ).status_code == 409
    # Payee has spent the money: the payer's bank refunds from its own funds.
    sink = await make_user(client, "Sink", bank_code="KAVB", balance=0)
    assert (await pay(client, payee, sink.vpa, "200")).json()["status"] == "SUCCESS"
    r = await client.post(
        f"/api/staff/disputes/{d2['id']}/resolve", headers=aur, json={"action": "refund"}
    )
    assert r.json()["status"] == "RESOLVED_REFUND"
    assert await balance_of(payer.account.id) == 1000_00
    detail = (await client.get(f"/api/psp/transactions/{t2['id']}", headers=payer.headers)).json()
    assert detail["dispute"]["status"] == "RESOLVED_REFUND"
    t3 = (await pay(client, payer, payee.vpa, "1")).json()
    d3 = (
        await client.post(
            f"/api/psp/transactions/{t3['id']}/dispute",
            headers=payer.headers,
            json={"reason": "other"},
        )
    ).json()
    r = await client.post(
        f"/api/staff/disputes/{d3['id']}/resolve",
        headers=aur,
        json={"action": "reject", "note": "Delivered"},
    )
    assert r.json()["status"] == "REJECTED"
    assert (
        await client.post(
            "/api/staff/disputes/00000000-0000-0000-0000-000000000000/resolve",
            headers=aur,
            json={"action": "reject"},
        )
    ).status_code == 404


async def test_failed_payment_cannot_be_disputed(client: AsyncClient) -> None:
    payer = await make_user(client, "Failed Disputer", balance=1_00)
    payee = await make_user(client, "Nobody")
    t = (await pay(client, payer, payee.vpa, "5")).json()
    r = await client.post(
        f"/api/psp/transactions/{t['id']}/dispute", headers=payer.headers, json={"reason": "other"}
    )
    assert r.status_code == 400


async def test_ops_metrics_ledger_scheduler_merchants(client: AsyncClient) -> None:
    payer = await make_user(client, "Ops Payer", balance=1000_00)
    payee = await make_user(client, "Ops Payee", bank_code="KAVB")
    await pay(client, payer, payee.vpa, "10")
    await pay(client, payer, payee.vpa, "100000")
    admin = await staff_headers(client, Role.platform_admin, None)
    m = (await client.get("/api/ops/metrics", params={"days": 7}, headers=admin)).json()
    assert m["total"] == 2 and m["success"] == 1 and m["success_rate"] == 50.0
    assert m["failure_reasons"][0]["code"] == "U30" and m["p95_latency_ms"] is not None
    assert m["top_banks"][0]["bank"] == "AURB" and m["per_day"] and m["hourly"]
    led = (await client.get("/api/ops/ledger", headers=admin)).json()
    assert led["healthy"] is True and led["invariants"]["sum_of_all_lines"] == 0
    assert any(a["account"] == "SETTLEMENT" for a in led["system_accounts"])
    assert set((await client.post("/api/ops/scheduler/run", headers=admin)).json()) == {
        "collects_expired",
        "mandates_run",
        "gateway_payments_expired",
        "webhooks_sent",
    }
    merchants = (await client.get("/api/ops/merchants", headers=admin)).json()
    wallet = next(x for x in merchants if x["name"] == "PayNova Balance")
    r = await client.post(f"/api/ops/merchants/{wallet['id']}/keys", headers=admin)
    assert r.status_code == 201 and r.json()["key_secret"].startswith("pnsk_test_")
    assert (
        await client.post(f"/api/ops/merchants/{payer.account.customer_id}/keys", headers=admin)
    ).status_code == 404
    assert (
        await client.post("/api/ops/topups/order_nope/refund", headers=admin)
    ).status_code == 404
    assert len((await client.get("/api/staff/audit", headers=admin)).json()) > 0
    _ = make_bank_account
