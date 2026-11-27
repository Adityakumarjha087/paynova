from __future__ import annotations

import asyncio
import json
from datetime import timedelta

import httpx
import respx
from httpx import AsyncClient
from sqlalchemy import select, update

from app.db import get_sessionmaker
from app.gateway import service as gw
from app.ledger.service import check_invariants
from app.models import GatewayPayment, WebhookDelivery, utcnow

from .conftest import PIN, balance_of, bank_login, make_bank_account, make_user, random_mobile
from .gw_helpers import basic, make_merchant, new_order


async def test_api_key_auth(client: AsyncClient) -> None:
    _, key_id, secret = await make_merchant(client)
    assert (await client.post("/gateway/v1/orders", json={"amount": 100})).status_code == 401
    assert (
        await client.post(
            "/gateway/v1/orders", headers=basic(key_id, "wrong"), json={"amount": 100}
        )
    ).status_code == 401
    assert (
        await client.post(
            "/gateway/v1/orders", headers=basic("pn_test_nope", secret), json={"amount": 100}
        )
    ).status_code == 401
    assert secret == gw.derive_secret(key_id) and secret.startswith("pnsk_test_")


async def test_order_creation_is_idempotent(client: AsyncClient) -> None:
    _, key_id, secret = await make_merchant(client)
    h = {**basic(key_id, secret), "Idempotency-Key": "ord-1"}
    body = {"amount": 12345, "receipt": "r-1", "notes": {"sku": "A1"}}
    o1 = (await client.post("/gateway/v1/orders", headers=h, json=body)).json()
    o2 = (await client.post("/gateway/v1/orders", headers=h, json=body)).json()
    assert o1["id"] == o2["id"] and o1["status"] == "created" and o1["amount_due"] == 12345
    conflict = await client.post("/gateway/v1/orders", headers=h, json={**body, "amount": 999})
    assert conflict.status_code == 409
    parallel = await asyncio.gather(
        *[
            client.post(
                "/gateway/v1/orders",
                headers={**basic(key_id, secret), "Idempotency-Key": "ord-par"},
                json=body,
            )
            for _ in range(6)
        ]
    )
    assert len({r.json()["id"] for r in parallel}) == 1
    assert (
        await client.post("/gateway/v1/orders", headers=basic(key_id, secret), json={"amount": 50})
    ).status_code == 400
    assert (
        await client.post(
            "/gateway/v1/orders",
            headers=basic(key_id, secret),
            json={"amount": 100, "currency": "USD"},
        )
    ).status_code == 400
    assert (
        await client.post(
            "/gateway/v1/orders", headers=basic(key_id, secret), json={"amount": 10**12}
        )
    ).status_code == 422
    got = (await client.get(f"/gateway/v1/orders/{o1['id']}", headers=basic(key_id, secret))).json()
    assert got["notes"] == {"sku": "A1"}
    _, k2, s2 = await make_merchant(client, "Other Merchant")
    assert (
        await client.get(f"/gateway/v1/orders/{o1['id']}", headers=basic(k2, s2))
    ).status_code == 404


async def test_checkout_view_and_sandbox_upi_outcomes(client: AsyncClient) -> None:
    merchant, key_id, secret = await make_merchant(client, "Sandbox Shop")
    order = await new_order(client, key_id, secret, 25000)
    view = (
        await client.get(f"/api/gateway/checkout/orders/{order['id']}", params={"key_id": key_id})
    ).json()
    assert view["merchant"]["name"] == "Sandbox Shop"
    assert view["upi_intent"].startswith(
        f"upi://pay?pa={merchant.vpa}&pn=Sandbox%20Shop&am=250.00&cu=INR"
    )
    assert (
        f"tr={order['id']}" in view["upi_intent"]
        and "success@paynova" in view["test_values"]["upi"]
    )
    assert (
        await client.get(
            f"/api/gateway/checkout/orders/{order['id']}", params={"key_id": "pn_test_other"}
        )
    ).status_code == 404

    fail = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={"method": "upi_collect", "vpa": "failure@paynova"},
        )
    ).json()
    assert (
        fail["status"] == "failed"
        and fail["error_code"] == "payment_declined"
        and "signature" not in fail
    )

    timeout = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={"method": "upi_collect", "vpa": "timeout@paynova"},
        )
    ).json()
    assert timeout["status"] == "pending"
    async with get_sessionmaker()() as s:
        await s.execute(
            update(GatewayPayment)
            .where(GatewayPayment.public_id == timeout["id"])
            .values(expires_at=utcnow() - timedelta(seconds=1))
        )
        await s.commit()
    polled = (await client.get(f"/api/gateway/checkout/payments/{timeout['id']}")).json()
    assert polled["status"] == "failed" and polled["error_code"] == "payment_timeout"

    ok = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={"method": "upi_collect", "vpa": "success@paynova"},
        )
    ).json()
    assert ok["status"] == "captured"
    assert gw.verify_payment_signature(key_id, secret, order["id"], ok["id"], ok["signature"])
    assert not gw.verify_payment_signature(key_id, secret, order["id"], ok["id"], "0" * 64)
    assert await balance_of(merchant.account.id) == 25000
    paid = (
        await client.get(f"/gateway/v1/orders/{order['id']}", headers=basic(key_id, secret))
    ).json()
    assert paid["status"] == "paid" and paid["attempts"] == 3 and paid["amount_due"] == 0
    again = await client.post(
        f"/api/gateway/checkout/orders/{order['id']}/pay",
        json={"method": "upi_collect", "vpa": "success@paynova"},
    )
    assert again.status_code == 409
    pays = (
        await client.get(
            f"/gateway/v1/orders/{order['id']}/payments", headers=basic(key_id, secret)
        )
    ).json()
    assert pays["count"] == 3
    assert (
        await client.get(f"/gateway/v1/payments/{ok['id']}", headers=basic(key_id, secret))
    ).json()["status"] == "captured"


async def test_real_upi_collect_debits_payer_bank_account(client: AsyncClient) -> None:
    merchant, key_id, secret = await make_merchant(client, "Collect Shop")
    payer = await make_user(client, "Gateway Payer", balance=1000_00)
    order = await new_order(client, key_id, secret, 349_00)
    p = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={"method": "upi_collect", "vpa": payer.vpa},
        )
    ).json()
    assert p["status"] == "pending"
    req = (await client.get("/api/psp/collect", headers=payer.headers)).json()["incoming"][0]
    assert req["amount_paise"] == 349_00 and "Collect Shop" in req["requester_name"]
    t = (
        await client.post(
            f"/api/psp/collect/{req['id']}/approve",
            headers=payer.headers,
            json={"linked_account_id": payer.linked_id, "pin": PIN},
        )
    ).json()
    assert t["status"] == "SUCCESS" and t["type"] == "GATEWAY"
    status = (await client.get(f"/api/gateway/checkout/payments/{p['id']}")).json()
    assert status["status"] == "captured" and status["signature"]
    assert await balance_of(payer.account.id) == 1000_00 - 349_00
    assert await balance_of(merchant.account.id) == 349_00


async def test_upi_collect_declined_in_app(client: AsyncClient) -> None:
    _, key_id, secret = await make_merchant(client, "Decline Shop")
    payer = await make_user(client, "Decliner")
    order = await new_order(client, key_id, secret)
    p = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={"method": "upi_collect", "vpa": payer.vpa},
        )
    ).json()
    req = (await client.get("/api/psp/collect", headers=payer.headers)).json()["incoming"][0]
    await client.post(f"/api/psp/collect/{req['id']}/decline", headers=payer.headers)
    assert (await client.get(f"/api/gateway/checkout/payments/{p['id']}")).json()[
        "status"
    ] == "failed"


async def test_upi_qr_paid_from_app_with_order_ref(client: AsyncClient) -> None:
    merchant, key_id, secret = await make_merchant(client, "QR Shop")
    payer = await make_user(client, "QR Payer", balance=1000_00)
    order = await new_order(client, key_id, secret, 120_00)
    qr = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay", json={"method": "upi_qr"}
        )
    ).json()
    assert qr["status"] == "pending" and qr["flow"] == "qr"
    t = (
        await client.post(
            "/api/psp/payments",
            headers=payer.headers,
            json={
                "payee": {"type": "vpa", "vpa": merchant.vpa},
                "amount": "120",
                "order_ref": order["id"],
                "linked_account_id": payer.linked_id,
                "pin": PIN,
            },
        )
    ).json()
    assert t["status"] == "SUCCESS"
    assert (await client.get(f"/api/gateway/checkout/payments/{qr['id']}")).json()[
        "status"
    ] == "captured"
    r = await client.post(
        "/api/psp/payments",
        headers=payer.headers,
        json={
            "payee": {"type": "vpa", "vpa": merchant.vpa},
            "amount": "120",
            "order_ref": order["id"],
            "linked_account_id": payer.linked_id,
            "pin": PIN,
        },
    )
    assert r.status_code == 409
    r = await client.post(
        "/api/psp/payments",
        headers=payer.headers,
        json={
            "payee": {"type": "vpa", "vpa": merchant.vpa},
            "amount": "120",
            "order_ref": order["id"],
        },
    )
    assert r.status_code == 400


async def test_card_flow_with_otp_and_test_cards(client: AsyncClient) -> None:
    merchant, key_id, secret = await make_merchant(client, "Card Shop")
    order = await new_order(client, key_id, secret, 999_00)
    card = {
        "method": "card",
        "card_number": "4111 1111 1111 1111",
        "card_expiry": "12/30",
        "card_cvv": "123",
    }
    bad = await client.post(
        f"/api/gateway/checkout/orders/{order['id']}/pay",
        json={**card, "card_number": "4111 1111 1111 1112"},
    )
    assert bad.status_code == 400
    assert (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay", json={**card, "card_cvv": "1"}
        )
    ).status_code == 400
    declined = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={**card, "card_number": "4000000000000002"},
        )
    ).json()
    assert declined["status"] == "failed" and declined["error_code"] == "card_declined"
    to = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={**card, "card_number": "4000000000000119"},
        )
    ).json()
    assert to["status"] == "pending"
    p = (await client.post(f"/api/gateway/checkout/orders/{order['id']}/pay", json=card)).json()
    assert p["status"] == "requires_otp" and p["card_last4"] == "1111"
    assert (
        await client.post(f"/api/gateway/checkout/payments/{p['id']}/otp", json={"otp": "000000"})
    ).status_code == 400
    ok = (
        await client.post(f"/api/gateway/checkout/payments/{p['id']}/otp", json={"otp": "123456"})
    ).json()
    assert ok["status"] == "captured" and ok["signature"]
    assert (
        await client.post(f"/api/gateway/checkout/payments/{p['id']}/otp", json={"otp": "123456"})
    ).status_code == 409
    assert await balance_of(merchant.account.id) == 999_00


async def test_simulate_endpoint(client: AsyncClient) -> None:
    _, key_id, secret = await make_merchant(client, "Sim Shop")
    order = await new_order(client, key_id, secret)
    p = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay", json={"method": "upi_qr"}
        )
    ).json()
    r = (
        await client.post(
            f"/api/gateway/checkout/payments/{p['id']}/simulate", json={"outcome": "failure"}
        )
    ).json()
    assert r["status"] == "failed"
    r2 = (
        await client.post(
            f"/api/gateway/checkout/payments/{p['id']}/simulate", json={"outcome": "success"}
        )
    ).json()
    assert r2["status"] == "failed"  # terminal states do not change
    nb = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={"method": "netbanking", "bank_code": "KAVB", "simulate": "success"},
        )
    ).json()
    assert nb["status"] == "captured"


async def test_netbanking_approved_in_bank_portal(client: AsyncClient) -> None:
    merchant, key_id, secret = await make_merchant(client, "NB Shop")
    customer = await make_bank_account(random_mobile(), "NB Customer", "AURB", 5000_00)
    order = await new_order(client, key_id, secret, 1499_00)
    p = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={"method": "netbanking", "bank_code": "AURB"},
        )
    ).json()
    assert p["status"] == "requires_bank_auth" and p["bank_redirect"] == f"/bank/AURB/pay/{p['id']}"
    h = await bank_login(client, customer)
    info = (await client.get(f"/api/bank/AURB/gateway-payments/{p['id']}", headers=h)).json()
    assert info["merchant"] == "NB Shop" and info["accounts"][0]["id"] == customer.id
    assert (
        await client.get(f"/api/bank/MERB/gateway-payments/{p['id']}", headers=h)
    ).status_code == 403
    r = await client.post(
        f"/api/bank/AURB/gateway-payments/{p['id']}/approve",
        headers=h,
        json={"account_id": customer.id},
    )
    assert r.json()["status"] == "captured"
    assert await balance_of(customer.id) == 5000_00 - 1499_00
    assert await balance_of(merchant.account.id) == 1499_00
    assert (
        await client.post(
            f"/api/bank/AURB/gateway-payments/{p['id']}/approve",
            headers=h,
            json={"account_id": customer.id},
        )
    ).status_code == 409
    order2 = await new_order(client, key_id, secret, 100_00)
    p2 = (
        await client.post(
            f"/api/gateway/checkout/orders/{order2['id']}/pay",
            json={"method": "netbanking", "bank_code": "AURB"},
        )
    ).json()
    assert (
        await client.post(f"/api/bank/AURB/gateway-payments/{p2['id']}/decline", headers=h)
    ).json()["status"] == "failed"
    assert (
        await client.post(f"/api/bank/AURB/gateway-payments/{p2['id']}/decline", headers=h)
    ).status_code == 409
    order3 = await new_order(client, key_id, secret, 100_00)
    p3 = (
        await client.post(
            f"/api/gateway/checkout/orders/{order3['id']}/pay",
            json={"method": "netbanking", "bank_code": "AURB"},
        )
    ).json()
    other = await make_bank_account(random_mobile(), "Someone Else", "AURB")
    assert (
        await client.post(
            f"/api/bank/AURB/gateway-payments/{p3['id']}/approve",
            headers=h,
            json={"account_id": other.id},
        )
    ).status_code == 404


async def test_refunds_partial_full_and_never_exceed_captured(client: AsyncClient) -> None:
    merchant, key_id, secret = await make_merchant(client, "Refund Shop")
    payer = await make_user(client, "Refund Payer", balance=1000_00)
    order = await new_order(client, key_id, secret, 500_00)
    await client.post(
        f"/api/gateway/checkout/orders/{order['id']}/pay",
        json={"method": "upi_collect", "vpa": payer.vpa},
    )
    req = (await client.get("/api/psp/collect", headers=payer.headers)).json()["incoming"][0]
    await client.post(
        f"/api/psp/collect/{req['id']}/approve",
        headers=payer.headers,
        json={"linked_account_id": payer.linked_id, "pin": PIN},
    )
    pid = (
        await client.get(
            f"/gateway/v1/orders/{order['id']}/payments", headers=basic(key_id, secret)
        )
    ).json()["items"][0]["id"]
    h = basic(key_id, secret)
    r1 = (
        await client.post(
            f"/gateway/v1/payments/{pid}/refund",
            headers=h,
            json={"amount": 100_00, "notes": {"reason": "size"}},
        )
    ).json()
    assert r1["status"] == "processed" and r1["amount"] == 100_00
    assert await balance_of(payer.account.id) == 1000_00 - 400_00
    too_much = await client.post(
        f"/gateway/v1/payments/{pid}/refund", headers=h, json={"amount": 400_01}
    )
    assert too_much.status_code == 400
    # Concurrent refunds for the remaining 400 can never exceed it.
    results = await asyncio.gather(
        *[
            client.post(f"/gateway/v1/payments/{pid}/refund", headers=h, json={"amount": 150_00})
            for _ in range(4)
        ]
    )
    assert sorted(r.status_code for r in results) == [200, 200, 400, 400]
    rest = (await client.post(f"/gateway/v1/payments/{pid}/refund", headers=h, json={})).json()
    assert rest["amount"] == 100_00
    pay = (await client.get(f"/gateway/v1/payments/{pid}", headers=h)).json()
    assert pay["status"] == "refunded" and pay["amount_refunded"] == 500_00
    assert (
        await client.post(f"/gateway/v1/payments/{pid}/refund", headers=h, json={})
    ).status_code == 400
    assert (
        await balance_of(payer.account.id) == 1000_00 and await balance_of(merchant.account.id) == 0
    )
    got = (await client.get(f"/gateway/v1/refunds/{r1['id']}", headers=h)).json()
    assert got["payment_id"] == pid
    assert (await client.get("/gateway/v1/refunds/rfnd_nope", headers=h)).status_code == 404
    _, k2, s2 = await make_merchant(client, "Thief")
    assert (
        await client.post(f"/gateway/v1/payments/{pid}/refund", headers=basic(k2, s2), json={})
    ).status_code == 404
    async with get_sessionmaker()() as s:
        assert (await check_invariants(s))["unbalanced_entries"] == 0


async def test_refund_fails_when_merchant_balance_insufficient(client: AsyncClient) -> None:
    merchant, key_id, secret = await make_merchant(client, "Broke Shop")
    order = await new_order(client, key_id, secret, 200_00)
    p = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={"method": "upi_collect", "vpa": "success@paynova"},
        )
    ).json()
    sink = await make_user(client, "Sink Two")
    from .conftest import pay as psp_pay

    assert (await psp_pay(client, merchant, sink.vpa, "200")).json()["status"] == "SUCCESS"
    r = await client.post(
        f"/gateway/v1/payments/{p['id']}/refund", headers=basic(key_id, secret), json={}
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "U30"
    pay = (
        await client.get(f"/gateway/v1/payments/{p['id']}", headers=basic(key_id, secret))
    ).json()
    assert pay["amount_refunded"] == 0
    fail_order = await new_order(client, key_id, secret, 200_00)
    f = (
        await client.post(
            f"/api/gateway/checkout/orders/{fail_order['id']}/pay",
            json={"method": "upi_collect", "vpa": "failure@paynova"},
        )
    ).json()
    assert (
        await client.post(
            f"/gateway/v1/payments/{f['id']}/refund", headers=basic(key_id, secret), json={}
        )
    ).status_code == 400


async def test_webhooks_signed_retried_and_logged(client: AsyncClient) -> None:
    merchant, key_id, secret = await make_merchant(client, "Hook Shop")
    wh = (
        await client.post(
            "/api/merchant/webhooks",
            headers=merchant.headers,
            json={
                "url": "https://merchant.example/hooks",
                "events": ["payment.captured", "refund.processed"],
            },
        )
    ).json()
    assert wh["secret"].startswith("whsec_")
    assert (
        await client.post(
            "/api/merchant/webhooks",
            headers=merchant.headers,
            json={"url": "https://x.example", "events": ["nope"]},
        )
    ).status_code == 400
    order = await new_order(client, key_id, secret)
    await client.post(
        f"/api/gateway/checkout/orders/{order['id']}/pay",
        json={"method": "upi_collect", "vpa": "success@paynova"},
    )
    received: list[httpx.Request] = []
    with respx.mock(assert_all_called=True) as mock:
        route = mock.post("https://merchant.example/hooks")
        route.side_effect = [httpx.Response(500), httpx.Response(200)]

        def capture(request: httpx.Request) -> httpx.Response:
            received.append(request)
            return httpx.Response(500 if len(received) == 1 else 200)

        route.side_effect = capture
        assert await gw.deliver_due() == 1
        async with get_sessionmaker()() as s:
            d = await s.scalar(select(WebhookDelivery))
            assert (
                d is not None
                and d.status == "retrying"
                and d.attempts == 1
                and d.last_status_code == 500
            )
            assert d.next_attempt_at is not None and d.next_attempt_at > utcnow()
        assert await gw.deliver_due() == 0  # backoff not elapsed
        async with get_sessionmaker()() as s:
            await s.execute(update(WebhookDelivery).values(next_attempt_at=utcnow()))
            await s.commit()
        assert await gw.deliver_due() == 1
    body = received[-1].content
    assert received[-1].headers["X-PayNova-Signature"] == gw.sign_webhook(wh["secret"], body)
    event = json.loads(body)
    assert (
        event["event"] == "payment.captured"
        and event["payload"]["payment"]["order_id"] == order["id"]
    )
    log = (await client.get("/api/merchant/webhook-deliveries", headers=merchant.headers)).json()
    assert log[0]["status"] == "delivered" and log[0]["attempts"] == 2
    # Manual redelivery from the console.
    r = await client.post(
        f"/api/merchant/webhook-deliveries/{log[0]['id']}/retry", headers=merchant.headers
    )
    assert r.json()["status"] == "pending"
    other, _, _ = await make_merchant(client, "Nosy Shop")
    assert (
        await client.post(
            f"/api/merchant/webhook-deliveries/{log[0]['id']}/retry", headers=other.headers
        )
    ).status_code == 404


async def test_webhook_gives_up_after_max_attempts(client: AsyncClient, settings) -> None:  # type: ignore[no-untyped-def]
    settings(webhook_max_attempts=2)
    merchant, key_id, secret = await make_merchant(client, "Down Shop")
    await client.post(
        "/api/merchant/webhooks", headers=merchant.headers, json={"url": "https://down.example/h"}
    )
    order = await new_order(client, key_id, secret)
    await client.post(
        f"/api/gateway/checkout/orders/{order['id']}/pay",
        json={"method": "upi_collect", "vpa": "failure@paynova"},
    )
    with respx.mock() as mock:
        mock.post("https://down.example/h").mock(side_effect=httpx.ConnectError("refused"))
        await gw.deliver_due()
        async with get_sessionmaker()() as s:
            await s.execute(update(WebhookDelivery).values(next_attempt_at=utcnow()))
            await s.commit()
        await gw.deliver_due()
    log = (await client.get("/api/merchant/webhook-deliveries", headers=merchant.headers)).json()
    assert (
        log[0]["event"] == "payment.failed"
        and log[0]["status"] == "failed"
        and "ConnectError" in log[0]["last_error"]
    )
    assert (
        gw.backoff_seconds(1) == 10
        and gw.backoff_seconds(3) == 90
        and gw.backoff_seconds(20) == 3600
    )


async def test_merchant_console(client: AsyncClient) -> None:
    merchant, key_id, secret = await make_merchant(client, "Console Shop")
    order = await new_order(client, key_id, secret, 300_00)
    p = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={"method": "upi_collect", "vpa": "success@paynova"},
        )
    ).json()
    o2 = await new_order(client, key_id, secret, 100_00)
    await client.post(
        f"/api/gateway/checkout/orders/{o2['id']}/pay",
        json={"method": "upi_collect", "vpa": "failure@paynova"},
    )
    h = merchant.headers
    ov = (await client.get("/api/merchant/overview", headers=h)).json()
    assert (
        ov["captured_count"] == 1
        and ov["failed_count"] == 1
        and ov["success_rate"] == 50.0
        and ov["by_method"] == {"upi": 1}
    )
    assert len((await client.get("/api/merchant/orders", headers=h)).json()) == 2
    assert len((await client.get("/api/merchant/payments", headers=h)).json()) == 2
    rf = (
        await client.post(
            f"/api/merchant/payments/{p['id']}/refund", headers=h, json={"amount": 50_00}
        )
    ).json()
    assert rf["amount"] == 50_00
    assert len((await client.get("/api/merchant/refunds", headers=h)).json()) == 1
    st = (await client.get("/api/merchant/settlements", headers=h)).json()
    assert st[0]["gross"] == 300_00 and st[0]["refunds"] == 50_00 and st[0]["net"] == 250_00
    api_st = (await client.get("/gateway/v1/settlements", headers=basic(key_id, secret))).json()
    assert api_st["count"] == 1
    keys = (await client.get("/api/merchant/keys", headers=h)).json()
    assert keys[0]["key_id"] == key_id and "secret" not in json.dumps(keys)
    new = (await client.post("/api/merchant/keys", headers=h)).json()
    assert new["key_secret"] == gw.derive_secret(new["key_id"])
    assert (await client.post(f"/api/merchant/keys/{key_id}/revoke", headers=h)).json()[
        "status"
    ] == "revoked"
    assert (
        await client.post("/gateway/v1/orders", headers=basic(key_id, secret), json={"amount": 100})
    ).status_code == 401
    assert (await client.post("/api/merchant/keys/pn_test_x/revoke", headers=h)).status_code == 404
    wh = (
        await client.post("/api/merchant/webhooks", headers=h, json={"url": "https://a.example/h"})
    ).json()
    assert len((await client.get("/api/merchant/webhooks", headers=h)).json()) == 1
    assert (await client.delete(f"/api/merchant/webhooks/{wh['id']}", headers=h)).status_code == 204
    assert (await client.delete(f"/api/merchant/webhooks/{wh['id']}", headers=h)).status_code == 404
    regular = await make_user(client, "Not A Merchant")
    assert (await client.get("/api/merchant/overview", headers=regular.headers)).status_code == 403


async def test_gateway_config_and_unknown_objects(client: AsyncClient) -> None:
    cfg = (await client.get("/api/gateway/config")).json()
    assert (
        cfg["provider"] == "demo"
        and cfg["razorpay_key_id"] is None
        and cfg["sandbox"]["otp"] == "123456"
    )
    assert (await client.get("/api/gateway/checkout/orders/order_missing")).status_code == 404
    assert (await client.get("/api/gateway/checkout/payments/pay_missing")).status_code == 404
    _, key_id, secret = await make_merchant(client)
    order = await new_order(client, key_id, secret)
    r = await client.post(
        f"/api/gateway/checkout/orders/{order['id']}/pay",
        json={"method": "netbanking", "bank_code": "ZZZZ"},
    )
    assert r.status_code == 404
    assert gw.luhn_ok("4111111111111111") and not gw.luhn_ok("4111111111111112")


async def test_merchant_without_bank_account_cannot_create_orders(client: AsyncClient) -> None:
    from .conftest import login_psp

    tokens = await login_psp(client, random_mobile())
    h = {"Authorization": f"Bearer {tokens['access_token']}"}
    await client.patch(
        "/api/psp/me", json={"full_name": "No Bank Merchant", "handle": "nobankshop"}, headers=h
    )
    async with get_sessionmaker()() as s:
        from app.models import PspUser

        u = await s.scalar(select(PspUser).where(PspUser.full_name == "No Bank Merchant"))
        assert u is not None
        u.is_merchant = True
        key, secret = await gw.create_key(s, u)
        await s.commit()
    r = await client.post(
        "/gateway/v1/orders", headers=basic(key.key_id, secret), json={"amount": 100}
    )
    assert r.status_code == 400 and "settlement" in r.json()["error"]["message"]
