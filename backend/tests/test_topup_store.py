from __future__ import annotations

import json

import httpx
import respx
from httpx import AsyncClient
from sqlalchemy import select

from app.db import get_sessionmaker
from app.gateway import service as gw
from app.models import DemoStoreOrder, MerchantKey, PspUser, Vpa, WebhookEndpoint
from app.security import hmac_sha256_hex

from .conftest import PIN, balance_of, make_bank_account, make_user, pay

RZP = "https://api.razorpay.com/v1"
# Obviously fake test credentials, assembled at runtime.
FAKE_KEY_ID = "rzp_test_" + "FAKEKEY000"
FAKE_KEY_SECRET = "fake-secret-" + "for-tests-only"
FAKE_WEBHOOK_SECRET = "fake-webhook-" + "secret"


async def test_demo_topup_via_card_then_spend_from_wallet(client: AsyncClient) -> None:
    u = await make_user(client, "Topper", balance=0)
    friend = await make_user(client, "Wallet Friend", balance=0)
    r = await client.post(
        "/api/psp/wallet/topup",
        headers={**u.headers, "Idempotency-Key": "t1"},
        json={"amount": "500"},
    )
    assert r.status_code == 201
    top = r.json()
    assert top["provider"] == "demo" and top["checkout_url"].startswith(
        f"/checkout/{top['order_id']}"
    )
    again = (
        await client.post(
            "/api/psp/wallet/topup",
            headers={**u.headers, "Idempotency-Key": "t1"},
            json={"amount": "500"},
        )
    ).json()
    assert again["order_id"] == top["order_id"]
    view = (await client.get(f"/api/gateway/checkout/orders/{top['order_id']}")).json()
    assert view["order"]["purpose"] == "topup" and view["merchant"]["name"] == "PayNova Balance"
    p = (
        await client.post(
            f"/api/gateway/checkout/orders/{top['order_id']}/pay",
            json={
                "method": "card",
                "card_number": "4111111111111111",
                "card_expiry": "11/30",
                "card_cvv": "321",
            },
        )
    ).json()
    p = (
        await client.post(f"/api/gateway/checkout/payments/{p['id']}/otp", json={"otp": "123456"})
    ).json()
    assert p["status"] == "captured"
    bad = await client.post(
        "/api/psp/wallet/topup/verify",
        headers=u.headers,
        json={"order_id": top["order_id"], "payment_id": p["id"], "signature": "nope"},
    )
    assert bad.status_code == 400
    ok = (
        await client.post(
            "/api/psp/wallet/topup/verify",
            headers=u.headers,
            json={"order_id": top["order_id"], "payment_id": p["id"], "signature": p["signature"]},
        )
    ).json()
    assert ok == {"status": "paid", "wallet_balance_paise": 500_00}
    assert (
        await client.post(
            "/api/psp/wallet/topup/verify",
            headers=friend.headers,
            json={"order_id": top["order_id"], "payment_id": p["id"], "signature": p["signature"]},
        )
    ).status_code == 404
    t = (
        await client.post(
            "/api/psp/payments",
            headers=u.headers,
            json={
                "payee": {"type": "vpa", "vpa": friend.vpa},
                "amount": "120",
                "source": "wallet",
                "note": "Snacks",
            },
        )
    ).json()
    assert t["status"] == "SUCCESS" and t["payer_bank"] == "PNVA"
    assert (await client.get("/api/psp/wallet", headers=u.headers)).json()[
        "balance_paise"
    ] == 380_00
    assert await balance_of(friend.account.id) == 120_00
    too_big = await client.post(
        "/api/psp/wallet/topup", headers=u.headers, json={"amount": "10000"}
    )
    assert too_big.json()["error"]["code"] == "Z8"


async def test_topup_via_upi_collect_from_own_bank(client: AsyncClient) -> None:
    u = await make_user(client, "UPI Topper", balance=1000_00)
    top = (
        await client.post("/api/psp/wallet/topup", headers=u.headers, json={"amount": "200"})
    ).json()
    await client.post(
        f"/api/gateway/checkout/orders/{top['order_id']}/pay",
        json={"method": "upi_collect", "vpa": u.vpa},
    )
    req = (await client.get("/api/psp/collect", headers=u.headers)).json()["incoming"][0]
    t = (
        await client.post(
            f"/api/psp/collect/{req['id']}/approve",
            headers=u.headers,
            json={"linked_account_id": u.linked_id, "pin": PIN},
        )
    ).json()
    assert t["status"] == "SUCCESS" and t["type"] == "TOPUP"
    assert await balance_of(u.account.id) == 800_00
    assert (await client.get("/api/psp/wallet", headers=u.headers)).json()[
        "balance_paise"
    ] == 200_00


async def test_razorpay_topup_with_mocked_http(client: AsyncClient, settings) -> None:  # type: ignore[no-untyped-def]
    settings(
        gateway_provider="razorpay",
        razorpay_key_id=FAKE_KEY_ID,
        razorpay_key_secret=FAKE_KEY_SECRET,
        razorpay_webhook_secret=FAKE_WEBHOOK_SECRET,
    )
    u = await make_user(client, "Rzp User", balance=0)
    with respx.mock(assert_all_mocked=True) as mock:
        orders = mock.post(f"{RZP}/orders").mock(
            return_value=httpx.Response(
                200, json={"id": "order_RZPFAKE1", "amount": 30000, "receipt": "topup-x"}
            )
        )
        top = (
            await client.post(
                "/api/psp/wallet/topup",
                headers={**u.headers, "Idempotency-Key": "rz"},
                json={"amount": "300"},
            )
        ).json()
        assert top == {
            "provider": "razorpay",
            "order_id": "order_RZPFAKE1",
            "key_id": FAKE_KEY_ID,
            "amount": 30000,
            "currency": "INR",
            "name": "PayNova",
            "description": "Add money to PayNova Balance",
            "prefill": {"contact": u.mobile, "name": "Rzp User"},
        }
        again = (
            await client.post(
                "/api/psp/wallet/topup",
                headers={**u.headers, "Idempotency-Key": "rz"},
                json={"amount": "300"},
            )
        ).json()
        assert again["order_id"] == "order_RZPFAKE1" and orders.call_count == 1
        sent = json.loads(orders.calls[0].request.content)
        assert sent["amount"] == 30000 and orders.calls[0].request.headers[
            "authorization"
        ].startswith("Basic ")
    wallet = (await client.get("/api/psp/wallet", headers=u.headers)).json()
    assert wallet["gateway_provider"] == "razorpay" and wallet["razorpay_key_id"] == FAKE_KEY_ID
    bad = await client.post(
        "/api/psp/wallet/topup/verify",
        headers=u.headers,
        json={"order_id": "order_RZPFAKE1", "payment_id": "pay_RZP1", "signature": "bad"},
    )
    assert bad.status_code == 400
    sig = hmac_sha256_hex(FAKE_KEY_SECRET, "order_RZPFAKE1|pay_RZP1")
    ok = (
        await client.post(
            "/api/psp/wallet/topup/verify",
            headers=u.headers,
            json={"order_id": "order_RZPFAKE1", "payment_id": "pay_RZP1", "signature": sig},
        )
    ).json()
    assert ok["wallet_balance_paise"] == 300_00
    # The webhook for the same payment is idempotent: no double credit.
    event = {
        "event": "payment.captured",
        "payload": {
            "payment": {"entity": {"id": "pay_RZP1", "order_id": "order_RZPFAKE1", "amount": 30000}}
        },
    }
    raw = json.dumps(event).encode()
    r = await client.post(
        "/api/gateway/razorpay/webhook",
        content=raw,
        headers={
            "X-Razorpay-Signature": hmac_sha256_hex(FAKE_WEBHOOK_SECRET, raw),
            "Content-Type": "application/json",
        },
    )
    assert r.status_code == 200
    assert (await client.get("/api/psp/wallet", headers=u.headers)).json()[
        "balance_paise"
    ] == 300_00
    r = await client.post(
        "/api/gateway/razorpay/webhook", content=raw, headers={"X-Razorpay-Signature": "forged"}
    )
    assert r.status_code == 401
    # Refund path (ops): Razorpay refund API, then the ledger reversal.
    from app.models import Role

    from .conftest import staff_headers

    admin = await staff_headers(client, Role.platform_admin, None)
    with respx.mock() as mock:
        mock.post(f"{RZP}/payments/pay_RZP1/refund").mock(
            return_value=httpx.Response(200, json={"id": "rfnd_RZP1", "amount": 10000})
        )
        r = await client.post(
            "/api/ops/topups/order_RZPFAKE1/refund", params={"amount": 10000}, headers=admin
        )
        assert r.status_code == 200 and r.json()["provider_refund_id"] == "rfnd_RZP1"
        mock.post(f"{RZP}/payments/pay_RZP1/refund").mock(
            return_value=httpx.Response(400, json={"error": {"description": "bad"}})
        )
        r = await client.post("/api/ops/topups/order_RZPFAKE1/refund", headers=admin)
        assert r.status_code == 502
        assert (
            await client.post(
                "/api/ops/topups/order_RZPFAKE1/refund", params={"amount": 999999}, headers=admin
            )
        ).status_code == 400
    assert (await client.get("/api/psp/wallet", headers=u.headers)).json()[
        "balance_paise"
    ] == 200_00


async def test_razorpay_webhook_credits_when_client_never_verifies(
    client: AsyncClient, settings
) -> None:  # type: ignore[no-untyped-def]
    settings(
        gateway_provider="razorpay",
        razorpay_key_id=FAKE_KEY_ID,
        razorpay_key_secret=FAKE_KEY_SECRET,
        razorpay_webhook_secret=FAKE_WEBHOOK_SECRET,
    )
    u = await make_user(client, "Webhook Only", balance=0)
    with respx.mock() as mock:
        mock.post(f"{RZP}/orders").mock(
            return_value=httpx.Response(200, json={"id": "order_RZPFAKE2"})
        )
        await client.post("/api/psp/wallet/topup", headers=u.headers, json={"amount": "50"})
        mock.post(f"{RZP}/orders").mock(side_effect=httpx.ConnectError("down"))
        r = await client.post("/api/psp/wallet/topup", headers=u.headers, json={"amount": "50"})
        assert r.status_code == 502
    raw = json.dumps(
        {
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"id": "pay_RZP2", "order_id": "order_RZPFAKE2"}}},
        }
    ).encode()
    await client.post(
        "/api/gateway/razorpay/webhook",
        content=raw,
        headers={"X-Razorpay-Signature": hmac_sha256_hex(FAKE_WEBHOOK_SECRET, raw)},
    )
    assert (await client.get("/api/psp/wallet", headers=u.headers)).json()["balance_paise"] == 50_00
    ignored = json.dumps({"event": "payment.failed"}).encode()
    r = await client.post(
        "/api/gateway/razorpay/webhook",
        content=ignored,
        headers={"X-Razorpay-Signature": hmac_sha256_hex(FAKE_WEBHOOK_SECRET, ignored)},
    )
    assert r.json() == {"status": "ok"}


async def test_razorpay_disabled_without_keys(client: AsyncClient, settings) -> None:  # type: ignore[no-untyped-def]
    settings(gateway_provider="razorpay")
    u = await make_user(client, "No Keys")
    r = await client.post("/api/psp/wallet/topup", headers=u.headers, json={"amount": "50"})
    assert r.status_code == 201 and r.json()["provider"] == "demo"  # falls back to the sandbox
    raw = b"{}"
    assert (
        await client.post(
            "/api/gateway/razorpay/webhook", content=raw, headers={"X-Razorpay-Signature": "x"}
        )
    ).status_code == 401


async def _setup_store(client: AsyncClient) -> str:
    acct = await make_bank_account("6000000002", "Nova Demo Store", "MERB", 0)
    async with get_sessionmaker()() as s:
        from app.models import LinkedAccount

        store = PspUser(
            mobile="6000000002",
            full_name="Nova Demo Store",
            is_merchant=True,
            merchant_category="shopping",
        )
        s.add(store)
        await s.flush()
        s.add(Vpa(handle="demostore@paynova", user_id=store.id, is_primary=True))
        import uuid as _uuid

        s.add(LinkedAccount(user_id=store.id, account_id=_uuid.UUID(acct.id), is_primary=True))
        s.add(MerchantKey(merchant_user_id=store.id, key_id="pn_test_demostore0001"))
        s.add(
            WebhookEndpoint(
                merchant_user_id=store.id,
                url="http://localhost:8000/api/demo-store/webhook",
                secret="whsec_store",
                events=[],
            )
        )
        await s.commit()
    return acct.id


async def test_demo_store_end_to_end(client: AsyncClient) -> None:
    assert (
        await client.post("/api/demo-store/orders", json={"product_id": "kaveri-mug"})
    ).status_code == 404
    store_acct = await _setup_store(client)
    products = (await client.get("/api/demo-store/products")).json()
    assert {p["id"] for p in products} >= {"kaveri-mug", "aurora-lamp"}
    assert (
        await client.post("/api/demo-store/orders", json={"product_id": "nope"})
    ).status_code == 404
    o = (await client.post("/api/demo-store/orders", json={"product_id": "kaveri-mug"})).json()
    assert o["amount"] == 349_00 and o["key_id"] == "pn_test_demostore0001"
    p = (
        await client.post(
            f"/api/gateway/checkout/orders/{o['order_id']}/pay",
            json={"method": "netbanking", "bank_code": "AURB", "simulate": "success"},
        )
    ).json()
    bad = await client.post(
        "/api/demo-store/verify",
        json={"order_id": o["order_id"], "payment_id": p["id"], "signature": "0" * 64},
    )
    assert bad.status_code == 400
    ok = (
        await client.post(
            "/api/demo-store/verify",
            json={"order_id": o["order_id"], "payment_id": p["id"], "signature": p["signature"]},
        )
    ).json()
    assert ok["status"] == "paid" and ok["paid_via"] == "verify"
    assert (await client.get(f"/api/demo-store/orders/{o['order_id']}")).json()["status"] == "paid"
    assert await balance_of(store_acct) == 349_00
    # Webhook path: deliver the queued payment.captured event to the store's receiver (via the app itself).
    o2 = (await client.post("/api/demo-store/orders", json={"product_id": "nova-notebook"})).json()
    await client.post(
        f"/api/gateway/checkout/orders/{o2['order_id']}/pay",
        json={"method": "upi_collect", "vpa": "success@paynova"},
    )
    with respx.mock() as mock:

        async def forward(request: httpx.Request) -> httpx.Response:
            r = await client.post(
                "/api/demo-store/webhook", content=request.content, headers=dict(request.headers)
            )
            return httpx.Response(r.status_code, json=r.json())

        mock.post("http://localhost:8000/api/demo-store/webhook").mock(side_effect=forward)
        assert await gw.deliver_due() >= 2
    async with get_sessionmaker()() as s:
        so = await s.scalar(
            select(DemoStoreOrder).where(DemoStoreOrder.gateway_order_id == o2["order_id"])
        )
        assert so is not None and so.status == "paid" and so.paid_via == "webhook"
    r = await client.post(
        "/api/demo-store/webhook",
        content=b'{"event":"payment.captured"}',
        headers={"X-PayNova-Signature": "forged"},
    )
    assert r.status_code == 401
    assert (await client.get("/api/demo-store/orders/order_missing")).status_code == 404
    _ = pay, make_user
