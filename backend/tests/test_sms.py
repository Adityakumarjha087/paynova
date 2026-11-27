"""SMS notifications: providers, the messages each flow sends, inbox access rules, SSE and
failure isolation. No test touches the network (Twilio is mocked with respx)."""

from __future__ import annotations

import asyncio
import base64
import uuid
from datetime import UTC, datetime
from typing import Any
from urllib.parse import parse_qs

import httpx
import pytest
import respx
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy import select, update

from app.config import Settings
from app.db import get_sessionmaker
from app.events import get_broker
from app.models import Account, AccountStatus, SmsMessage
from app.notify import alerts, sms
from app.notify.sms import DeliveryResult, Sms

from .conftest import PIN, bank_login, make_bank_account, make_user, pay, random_mobile
from .gw_helpers import basic, make_merchant, new_order

TWILIO_URL = (
    "https://api.twilio.com/2010-04-01/Accounts/ACtest0000000000000000000000000000/Messages.json"
)


async def messages(mobile: str, kind: str | None = None) -> list[SmsMessage]:
    async with get_sessionmaker()() as s:
        q = select(SmsMessage).where(SmsMessage.to_mobile == mobile)
        if kind:
            q = q.where(SmsMessage.kind == kind)
        return list((await s.execute(q.order_by(SmsMessage.created_at))).scalars().all())


async def set_status(account_id: str, status: AccountStatus) -> None:
    async with get_sessionmaker()() as s:
        await s.execute(
            update(Account).where(Account.id == uuid.UUID(account_id)).values(status=status)
        )
        await s.commit()


def twilio_settings(settings: Any) -> None:
    settings(
        sms_provider="twilio",
        twilio_account_sid="ACtest0000000000000000000000000000",
        twilio_auth_token="test-token-not-real",
        twilio_from_number="+15005550006",
    )


# ---------------------------------------------------------------- formatting & config


def test_formatting_helpers() -> None:
    assert alerts.inr(1_23_456_78) == "Rs 1,23,456.78"
    assert alerts.inr(249_00) == "Rs 249.00"
    assert alerts.inr(1_00_00_000_00) == "Rs 1,00,00,000.00"
    assert alerts.ist_date(datetime(2026, 11, 26, 20, 0, tzinfo=UTC)) == "27-Nov-26"
    assert alerts.masked_account("1234560424") == "XX0424"
    assert sms.mask_mobile("9876500001") == "98xxxxxx01"
    assert sms.mask_mobile("123") == "xxx"
    assert sms.bank_sender("aurb") == "AURB-ALERT"


def test_settings_sms_defaults_and_production_without_twilio() -> None:
    prod = Settings(
        environment="production",
        jwt_secret="p" * 40,
        gateway_master_secret="g" * 40,
        cors_origins=["https://paynova.example"],
        sms_provider="twilio",  # selected but no keys: still a valid production config
    )
    assert prod.sms_provider == "twilio" and not prod.twilio_configured
    assert Settings().sms_provider == "demo" and Settings().sms_country_code == "+91"
    assert Settings(sms_country_code="44").sms_country_code == "+44"
    with pytest.raises(ValidationError):
        Settings(sms_country_code="+abc")


# ---------------------------------------------------------------- providers


async def test_demo_provider_stores_delivered_message() -> None:
    mobile = random_mobile()
    await sms.send(Sms(mobile, "PAYNVA", "hello from the demo inbox", "collect"))
    [m] = await messages(mobile)
    assert (m.status, m.provider, m.sender, m.kind) == ("delivered", "demo", "PAYNVA", "collect")
    assert m.provider_ref is None and m.error is None and m.created_at.tzinfo is not None


async def test_twilio_provider_posts_form_with_basic_auth(settings) -> None:  # type: ignore[no-untyped-def]
    twilio_settings(settings)
    mobile = random_mobile()
    with respx.mock(assert_all_called=True) as mock:
        route = mock.post(TWILIO_URL).mock(
            return_value=httpx.Response(201, json={"sid": "SM0123456789abcdef", "status": "queued"})
        )
        assert isinstance(sms.get_provider(), sms.TwilioSmsProvider)
        await sms.send(Sms(mobile, "AURB-ALERT", "Aurora Bank: test alert", "debit"))
        await sms.drain()
    req = route.calls.last.request
    form = {k: v[0] for k, v in parse_qs(req.content.decode()).items()}
    assert form == {"To": f"+91{mobile}", "From": "+15005550006", "Body": "Aurora Bank: test alert"}
    expected = base64.b64encode(b"ACtest0000000000000000000000000000:test-token-not-real")
    assert req.headers["Authorization"] == f"Basic {expected.decode()}"
    [m] = await messages(mobile)
    assert (m.status, m.provider, m.provider_ref) == ("sent", "twilio", "SM0123456789abcdef")
    assert "test-token" not in repr(sms.get_provider())


async def test_twilio_failure_is_stored_as_failed(settings) -> None:  # type: ignore[no-untyped-def]
    twilio_settings(settings)
    m1, m2, m3 = random_mobile(), random_mobile(), random_mobile()
    with respx.mock() as mock:
        mock.post(TWILIO_URL).mock(
            side_effect=[
                httpx.Response(400, json={"code": 21608, "message": "Unverified number"}),
                httpx.ConnectTimeout("boom"),
                httpx.Response(500, text="oops"),
            ]
        )
        await sms.send(Sms(m1, "PAYNVA", "a", "collect"))
        await sms.drain()
        await sms.send(Sms(m2, "PAYNVA", "b", "collect"))
        await sms.drain()
        await sms.send(Sms(m3, "PAYNVA", "c", "collect"))
        await sms.drain()
    [a] = await messages(m1)
    assert a.status == "failed" and a.error and "21608" in a.error
    [b] = await messages(m2)
    assert b.status == "failed" and b.error == "network: ConnectTimeout"
    [c] = await messages(m3)
    assert c.status == "failed" and c.error == "HTTP 500"


async def test_twilio_without_keys_falls_back_to_demo(settings, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    settings(sms_provider="twilio", twilio_account_sid=None)
    monkeypatch.setattr(sms, "_warned_unconfigured", False)
    assert isinstance(sms.get_provider(), sms.DemoSmsProvider)
    assert sms._warned_unconfigured is True
    assert isinstance(sms.get_provider(), sms.DemoSmsProvider)
    mobile = random_mobile()
    with respx.mock(assert_all_mocked=True):  # any HTTP call would fail the test
        await sms.send(Sms(mobile, "PAYNVA", "x", "collect"))
    assert (await messages(mobile))[0].provider == "demo"


# ---------------------------------------------------------------- flows


async def test_psp_login_otp_is_texted(client: AsyncClient) -> None:
    mobile = random_mobile()
    r = await client.post("/api/psp/auth/otp", json={"mobile": mobile})
    assert r.status_code == 200 and r.json()["dev_otp"] == "123456"
    [m] = await messages(mobile)
    assert m.kind == "otp" and m.sender == "PAYNVA"
    assert m.body.startswith("123456 is your PayNova sign-in code. Valid for 5 minutes.")


async def test_bank_login_and_pin_otps_are_texted(client: AsyncClient) -> None:
    mobile = random_mobile()
    acct = await make_bank_account(mobile, "Bank OTP User", "KAVB")
    await bank_login(client, acct)
    rows = await messages(mobile)
    assert len(rows) == 1 and rows[0].sender == "KAVB-ALERT" and rows[0].kind == "otp"
    assert "123456 is your Kaveri Co-operative Bank net-banking login OTP" in rows[0].body

    u = await make_user(client, "Pin User", bank_code="MERB")
    otps = await messages(u.mobile, "otp")
    assert [o.sender for o in otps] == ["PAYNVA", "MERB-ALERT"]
    assert f"UPI PIN for Meridian Bank A/c XX{u.account.account_number[-4:]}" in otps[1].body


async def _rows_for_customer(customer_id: str) -> list[SmsMessage]:
    from app.models import BankCustomer

    async with get_sessionmaker()() as s:
        c = await s.get(BankCustomer, uuid.UUID(customer_id))
        assert c is not None
    return await messages(c.mobile)


async def test_upi_payment_sends_debit_and_credit_alerts(client: AsyncClient) -> None:
    a = await make_user(client, "Riya Alert", bank_code="AURB", balance=1000_00)
    b = await make_user(client, "Kabir Alert", bank_code="MERB", balance=0)
    t = (await pay(client, a, b.vpa, "249")).json()
    assert t["status"] == "SUCCESS"
    [debit] = await messages(a.mobile, "debit")
    assert debit.sender == "AURB-ALERT"
    assert debit.body.startswith(
        f"Aurora Bank: A/c XX{a.account.account_number[-4:]} debited Rs 249.00 on "
    )
    assert f"to {b.vpa}. UPI Ref {t['utr']}." in debit.body and "1800-000-0000" in debit.body
    [credit] = await messages(b.mobile, "credit")
    assert credit.sender == "MERB-ALERT"
    assert f"A/c XX{b.account.account_number[-4:]} credited Rs 249.00" in credit.body
    assert f"from {a.vpa}. UPI Ref {t['utr']}." in credit.body
    assert not await messages(b.mobile, "debit")


async def test_reversal_alert_when_credit_leg_fails(client: AsyncClient) -> None:
    a = await make_user(client, "Rev Payer", balance=1000_00)
    b = await make_user(client, "Rev Payee", bank_code="KAVB", balance=0)
    await set_status(b.account.id, AccountStatus.frozen)
    t = (await pay(client, a, b.vpa, "300")).json()
    assert t["status"] == "REVERSED"
    kinds = [m.kind for m in await messages(a.mobile) if m.kind != "otp"]
    assert kinds == ["debit", "reversal"]
    [rev] = await messages(a.mobile, "reversal")
    assert "Rs 300.00 reversed to A/c" in rev.body and "could not complete" in rev.body
    assert not await messages(b.mobile, "credit")


async def test_failed_payment_sends_no_alert(client: AsyncClient) -> None:
    a = await make_user(client, "Poor Payer", balance=10_00)
    b = await make_user(client, "Rich Payee", balance=0)
    assert (await pay(client, a, b.vpa, "500")).json()["status"] == "FAILED"
    assert not await messages(a.mobile, "debit")


async def test_neft_transfer_alerts(client: AsyncClient) -> None:
    sender = await make_bank_account(random_mobile(), "NEFT SMS Sender", "AURB", 50_000_00)
    receiver = await make_bank_account(random_mobile(), "NEFT SMS Receiver", "MERB", 0)
    h = await bank_login(client, sender)
    ben = (
        await client.post(
            "/api/bank/AURB/beneficiaries",
            headers=h,
            json={
                "name": "Receiver",
                "account_number": receiver.account_number,
                "ifsc": receiver.ifsc,
            },
        )
    ).json()
    t = (
        await client.post(
            "/api/bank/AURB/transfers",
            headers=h,
            json={
                "from_account_id": sender.id,
                "beneficiary_id": ben["id"],
                "amount": "1234.50",
                "mode": "NEFT",
            },
        )
    ).json()
    assert t["status"] == "SUCCESS"
    [debit] = [m for m in await _rows_for_customer(sender.customer_id) if m.kind == "debit"]
    assert "debited Rs 1,234.50" in debit.body and f"NEFT Ref {t['utr']}" in debit.body
    assert "to NEFT SMS Receiver" in debit.body
    [credit] = [m for m in await _rows_for_customer(receiver.customer_id) if m.kind == "credit"]
    assert credit.sender == "MERB-ALERT" and "from NEFT SMS Sender" in credit.body


async def test_collect_request_is_texted_to_payer(client: AsyncClient) -> None:
    requester = await make_user(client, "Collect Asker", balance=0)
    payer = await make_user(client, "Collect Payer")
    r = await client.post(
        "/api/psp/collect",
        headers=requester.headers,
        json={"payer_vpa": payer.vpa, "amount": "120"},
    )
    assert r.status_code == 201
    [m] = await messages(payer.mobile, "collect")
    assert m.sender == "PAYNVA"
    assert m.body == (
        f"{requester.vpa} has requested Rs 120.00 on PayNova. Open the app to approve or "
        "decline. Ignore if you don't know them."
    )
    # Split bill: one SMS per person asked.
    other = await make_user(client, "Split Friend")
    r = await client.post(
        "/api/psp/split",
        headers=requester.headers,
        json={"vpas": [payer.vpa, other.vpa], "total": "300", "include_me": True},
    )
    assert r.status_code == 201, r.text
    assert len(await messages(payer.mobile, "collect")) == 2
    assert len(await messages(other.mobile, "collect")) == 1


async def test_gateway_capture_and_refund_confirmations(client: AsyncClient) -> None:
    merchant, key_id, secret = await make_merchant(client, "Nova Demo Store")
    payer = await make_user(client, "Checkout Payer", balance=1000_00)
    order = await new_order(client, key_id, secret, 349_00)
    p = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay",
            json={"method": "upi_collect", "vpa": payer.vpa},
        )
    ).json()
    [collect] = await messages(payer.mobile, "collect")
    assert "requested Rs 349.00" in collect.body
    req = (await client.get("/api/psp/collect", headers=payer.headers)).json()["incoming"][0]
    t = (
        await client.post(
            f"/api/psp/collect/{req['id']}/approve",
            headers=payer.headers,
            json={"linked_account_id": payer.linked_id, "pin": PIN},
        )
    ).json()
    assert t["status"] == "SUCCESS"
    [conf] = await messages(payer.mobile, "gateway")
    assert conf.sender == "PNCHKT"
    assert conf.body == (
        f"Paid Rs 349.00 to Nova Demo Store via PayNova Checkout, Payment ID {p['id']}. "
        "-PayNova Checkout"
    )
    assert len(await messages(payer.mobile, "debit")) == 1
    assert len(await messages(merchant.mobile, "credit")) == 1

    r = await client.post(
        f"/gateway/v1/payments/{p['id']}/refund", headers=basic(key_id, secret), json={}
    )
    assert r.status_code == 200, r.text
    refunds = await messages(payer.mobile, "refund")
    assert sorted(m.sender for m in refunds) == ["AURB-ALERT", "PNCHKT"]
    bank_refund = next(m for m in refunds if m.sender == "AURB-ALERT")
    assert "Refund of Rs 349.00 from Nova Demo Store credited to A/c" in bank_refund.body
    gw_refund = next(m for m in refunds if m.sender == "PNCHKT")
    assert f"Payment ID {p['id']}" in gw_refund.body and r.json()["id"] in gw_refund.body
    assert len(await messages(merchant.mobile, "debit")) == 1


async def test_card_otp_goes_to_checkout_contact_or_is_skipped(client: AsyncClient) -> None:
    _, key_id, secret = await make_merchant(client, "Card Shop")
    card = {
        "method": "card",
        "card_number": "4111 1111 1111 1111",
        "card_expiry": "12/30",
        "card_cvv": "123",
    }
    contact = random_mobile()
    order = await new_order(client, key_id, secret, 99_00)
    p = (
        await client.post(
            f"/api/gateway/checkout/orders/{order['id']}/pay", json={**card, "contact": contact}
        )
    ).json()
    assert p["status"] == "requires_otp"
    [otp] = await messages(contact, "otp")
    assert otp.sender == "PNCHKT"
    assert otp.body.startswith("123456 is the OTP for your Rs 99.00 payment to Card Shop")
    assert "card XX1111" in otp.body
    done = await client.post(
        f"/api/gateway/checkout/payments/{p['id']}/otp", json={"otp": "123456"}
    )
    assert done.json()["status"] == "captured"
    [conf] = await messages(contact, "gateway")
    assert f"Payment ID {p['id']}" in conf.body
    # Card payments debit a card-network clearing account: no bank alert.
    assert not await messages(contact, "debit")

    # No mobile known for a test card without a contact: nothing is sent.
    order2 = await new_order(client, key_id, secret, 99_00)
    async with get_sessionmaker()() as s:
        before = len((await s.execute(select(SmsMessage.id))).all())
    p2 = (await client.post(f"/api/gateway/checkout/orders/{order2['id']}/pay", json=card)).json()
    assert p2["status"] == "requires_otp"
    async with get_sessionmaker()() as s:
        assert len((await s.execute(select(SmsMessage.id))).all()) == before
    bad = await client.post(
        f"/api/gateway/checkout/orders/{order2['id']}/pay", json={**card, "contact": "12345"}
    )
    assert bad.status_code == 422


# ---------------------------------------------------------------- inbox access rules


async def test_inbox_own_messages_newest_first(client: AsyncClient) -> None:
    a = await make_user(client, "Inbox Owner", balance=1000_00)
    b = await make_user(client, "Inbox Payee", balance=0)
    await pay(client, a, b.vpa, "10")
    r = await client.get("/api/sms/inbox", headers=a.headers)
    assert r.status_code == 200
    body = r.json()
    assert body["mobile"] == a.mobile and body["scope"] == "own"
    assert [i["kind"] for i in body["items"]] == ["debit", "otp", "otp"]
    item = body["items"][0]
    assert set(item) == {"id", "sender", "body", "kind", "status", "created_at"}
    assert item["status"] == "delivered" and item["sender"] == "AURB-ALERT"
    datetime.fromisoformat(item["created_at"])
    same = await client.get(f"/api/sms/inbox?mobile={a.mobile}&limit=1", headers=a.headers)
    assert same.json()["scope"] == "own" and len(same.json()["items"]) == 1


async def test_inbox_demo_mode_exposes_only_otps_of_others(client: AsyncClient) -> None:
    a = await make_user(client, "Demo Reader", balance=1000_00)
    b = await make_user(client, "Demo Victim", balance=0)
    await pay(client, a, b.vpa, "10")
    assert await messages(b.mobile, "credit")
    # Signed-in user peeking at someone else's number: OTPs only.
    r = (await client.get(f"/api/sms/inbox?mobile={b.mobile}", headers=a.headers)).json()
    assert r["scope"] == "demo_otp" and r["mobile"] == b.mobile
    assert r["items"] and {i["kind"] for i in r["items"]} == {"otp"}
    # Anonymous reader: OTPs only, never debit/credit alerts.
    r = (await client.get(f"/api/sms/inbox?mobile={a.mobile}")).json()
    assert r["scope"] == "demo_otp" and {i["kind"] for i in r["items"]} == {"otp"}
    assert all("debited" not in i["body"] for i in r["items"])
    # Validation and missing identity.
    assert (await client.get("/api/sms/inbox?mobile=12345")).status_code == 422
    assert (await client.get("/api/sms/inbox?mobile=98765000011")).status_code == 422
    assert (await client.get("/api/sms/inbox")).status_code == 401
    bad = await client.get("/api/sms/inbox", headers={"Authorization": "Bearer nope"})
    assert bad.status_code == 401


async def test_inbox_isolation_without_demo_mode(client: AsyncClient, settings) -> None:  # type: ignore[no-untyped-def]
    a = await make_user(client, "Iso A", balance=1000_00)
    b = await make_user(client, "Iso B", balance=0)
    await pay(client, a, b.vpa, "10")
    settings(demo_mode=False)
    assert (
        await client.get(f"/api/sms/inbox?mobile={b.mobile}", headers=a.headers)
    ).status_code == 403
    assert (await client.get(f"/api/sms/inbox?mobile={b.mobile}")).status_code == 401
    assert (await client.get("/api/sms/inbox")).status_code == 401
    own = (await client.get("/api/sms/inbox", headers=b.headers)).json()
    assert own["scope"] == "own" and "credit" in {i["kind"] for i in own["items"]}
    assert all(i["kind"] != "debit" for i in own["items"])


# ---------------------------------------------------------------- realtime


async def test_sms_is_published_over_sse(client: AsyncClient) -> None:
    requester = await make_user(client, "SSE Asker", balance=0)
    payer = await make_user(client, "SSE Payer")
    me = (await client.get("/api/psp/me", headers=payer.headers)).json()
    async with get_broker().subscribe(me["id"]) as q:
        await client.post(
            "/api/psp/collect",
            headers=requester.headers,
            json={"payer_vpa": payer.vpa, "amount": "75"},
        )
        events = []
        while not q.empty():
            events.append(q.get_nowait())
    sms_events = [e for e in events if e["type"] == "sms"]
    assert len(sms_events) == 1
    ev = sms_events[0]
    item = (await client.get("/api/sms/inbox", headers=payer.headers)).json()["items"][0]
    assert {k: v for k, v in ev.items() if k != "type"} == item
    assert ev["kind"] == "collect" and ev["sender"] == "PAYNVA"


# ---------------------------------------------------------------- failure isolation


class RaisingProvider:
    name = "demo"
    background = False

    async def deliver(self, msg: Sms) -> DeliveryResult:
        raise RuntimeError("provider down")


class SlowProvider:
    name = "twilio"
    background = True

    async def deliver(self, msg: Sms) -> DeliveryResult:
        await asyncio.sleep(0.2)
        return DeliveryResult("sent", provider_ref="SMslow")


async def test_provider_errors_never_break_payments_or_otps(
    client: AsyncClient, monkeypatch
) -> None:  # type: ignore[no-untyped-def]
    a = await make_user(client, "Iso Payer", balance=1000_00)
    b = await make_user(client, "Iso Payee", balance=0)
    monkeypatch.setattr(sms, "_override", RaisingProvider())
    t = (await pay(client, a, b.vpa, "20")).json()
    assert t["status"] == "SUCCESS"
    [m] = await messages(a.mobile, "debit")
    assert m.status == "failed" and m.error == "provider: RuntimeError"
    mobile = random_mobile()
    assert (await client.post("/api/psp/auth/otp", json={"mobile": mobile})).status_code == 200


async def test_storage_and_builder_errors_never_break_requests(
    client: AsyncClient, monkeypatch
) -> None:  # type: ignore[no-untyped-def]
    a = await make_user(client, "Store Fail Payer", balance=1000_00)
    b = await make_user(client, "Store Fail Payee", balance=0)

    def broken_sessionmaker() -> Any:
        raise RuntimeError("db down")

    monkeypatch.setattr(sms, "get_sessionmaker", broken_sessionmaker)
    mobile = random_mobile()
    assert (await client.post("/api/psp/auth/otp", json={"mobile": mobile})).status_code == 200
    assert (await pay(client, a, b.vpa, "5")).json()["status"] == "SUCCESS"
    monkeypatch.undo()

    async def broken_builder(*args: Any) -> list[Sms]:
        raise RuntimeError("template bug")

    monkeypatch.setattr(alerts, "transaction_alerts", broken_builder)
    assert (await pay(client, a, b.vpa, "6")).json()["status"] == "SUCCESS"
    assert not await messages(mobile)
    assert not await messages(a.mobile, "debit")


async def test_background_provider_does_not_block_and_drains(
    client: AsyncClient, monkeypatch
) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(sms, "_override", SlowProvider())
    mobile = random_mobile()
    r = await client.post("/api/psp/auth/otp", json={"mobile": mobile})
    assert r.status_code == 200
    assert not await messages(mobile)  # still in flight; the request did not wait
    await sms.drain()
    [m] = await messages(mobile)
    assert (m.status, m.provider, m.provider_ref) == ("sent", "twilio", "SMslow")
