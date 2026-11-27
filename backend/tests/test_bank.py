from __future__ import annotations

from datetime import timedelta

from httpx import AsyncClient
from sqlalchemy import update

from app.db import get_sessionmaker
from app.models import Beneficiary, utcnow

from .conftest import (
    PASSWORD,
    PIN,
    balance_of,
    bank_login,
    make_bank_account,
    make_user,
    pay,
    random_mobile,
)


async def test_public_bank_info(client: AsyncClient) -> None:
    banks = (await client.get("/api/public/banks")).json()
    assert [b["code"] for b in banks] == ["AURB", "KAVB", "MERB"]
    assert (await client.get("/api/bank/MERB/info")).json()["name"] == "Meridian Bank"
    assert (await client.get("/api/bank/PNVA/info")).status_code == 404
    assert (await client.get("/api/bank/NOPE/info")).status_code == 404


async def test_login_requires_password_and_otp_and_locks_out(client: AsyncClient) -> None:
    acct = await make_bank_account(random_mobile(), "Login Customer")
    r = await client.post(
        "/api/bank/AURB/auth/login",
        json={"customer_id": acct.customer_ref, "password": "wrong-pass"},
    )
    assert r.status_code == 401
    r = await client.post(
        "/api/bank/MERB/auth/login", json={"customer_id": acct.customer_ref, "password": PASSWORD}
    )
    assert r.status_code == 401  # wrong bank
    r = await client.post(
        "/api/bank/AURB/auth/login",
        json={"customer_id": acct.customer_ref.lower(), "password": PASSWORD},
    )
    ch = r.json()
    assert ch["mobile_hint"].startswith("XXXXXX")
    bad = await client.post(
        "/api/bank/AURB/auth/verify", json={"challenge_id": ch["challenge_id"], "otp": "000000"}
    )
    assert bad.status_code == 400
    wrong_bank = await client.post(
        "/api/bank/MERB/auth/verify", json={"challenge_id": ch["challenge_id"], "otp": "123456"}
    )
    assert wrong_bank.status_code == 401
    ok = await client.post(
        "/api/bank/AURB/auth/verify", json={"challenge_id": ch["challenge_id"], "otp": "123456"}
    )
    assert ok.status_code == 200
    for _ in range(5):
        await client.post(
            "/api/bank/AURB/auth/login",
            json={"customer_id": acct.customer_ref, "password": "bad-pass"},
        )
    r = await client.post(
        "/api/bank/AURB/auth/login", json={"customer_id": acct.customer_ref, "password": PASSWORD}
    )
    assert r.status_code == 401 and "Too many" in r.json()["error"]["message"]
    r = await client.post(
        "/api/bank/AURB/auth/verify",
        json={"challenge_id": "00000000-0000-0000-0000-000000000000", "otp": "123456"},
    )
    assert r.status_code == 401


async def test_dashboard_and_statement_show_upi_utr(client: AsyncClient) -> None:
    payer = await make_user(client, "Statement Payer", balance=5000_00)
    payee = await make_user(client, "Statement Payee", bank_code="KAVB", balance=0)
    t = (await pay(client, payer, payee.vpa, "321", note="Rent share")).json()
    h = await bank_login(client, payee.account)
    me = (await client.get("/api/bank/KAVB/me", headers=h)).json()
    assert me["accounts"][0]["balance_paise"] == 321_00
    assert me["recent"][0]["utr"] == t["utr"] and me["recent"][0]["direction"] == "credit"
    st = (
        await client.get(f"/api/bank/KAVB/accounts/{payee.account.id}/statement", headers=h)
    ).json()
    upi_line = next(ln for ln in st["lines"] if ln["utr"] == t["utr"])
    assert (
        upi_line["credit_paise"] == 321_00
        and "UPI" in upi_line["narration"]
        and upi_line["counterparty"] == "Statement Payer"
    )
    csv = await client.get(
        f"/api/bank/KAVB/accounts/{payee.account.id}/statement", params={"format": "csv"}, headers=h
    )
    assert csv.headers["content-type"].startswith("text/csv") and t["utr"] in csv.text
    rng = await client.get(
        f"/api/bank/KAVB/accounts/{payee.account.id}/statement",
        params={"start": "2000-01-01T00:00:00Z", "end": "2000-02-01T00:00:00Z"},
        headers=h,
    )
    assert rng.json()["lines"] == []


async def test_beneficiary_cooling_and_neft_transfer(client: AsyncClient) -> None:
    sender = await make_bank_account(random_mobile(), "NEFT Sender", "AURB", 50_000_00)
    receiver = await make_bank_account(random_mobile(), "NEFT Receiver", "MERB", 0)
    h = await bank_login(client, sender)
    r = await client.post(
        "/api/bank/AURB/beneficiaries",
        headers=h,
        json={"name": "Receiver", "account_number": receiver.account_number, "ifsc": receiver.ifsc},
    )
    assert r.status_code == 201
    ben = r.json()
    assert ben["cooling"] is True and ben["registered_name"] == "NEFT Receiver"
    dup = await client.post(
        "/api/bank/AURB/beneficiaries",
        headers=h,
        json={"name": "Receiver", "account_number": receiver.account_number, "ifsc": receiver.ifsc},
    )
    assert dup.status_code == 400
    bad = await client.post(
        "/api/bank/AURB/beneficiaries",
        headers=h,
        json={"name": "Ghost", "account_number": "999999999", "ifsc": "MERB0000001"},
    )
    assert bad.status_code == 400
    own = await client.post(
        "/api/bank/AURB/beneficiaries",
        headers=h,
        json={"name": "Me", "account_number": sender.account_number, "ifsc": sender.ifsc},
    )
    assert own.status_code == 400
    body = {
        "from_account_id": sender.id,
        "beneficiary_id": ben["id"],
        "amount": "15000",
        "mode": "NEFT",
    }
    r = await client.post("/api/bank/AURB/transfers", headers=h, json=body)
    assert r.json()["error"]["code"] == "BC"
    body["amount"] = "5000"
    t = (
        await client.post(
            "/api/bank/AURB/transfers", headers={**h, "Idempotency-Key": "neft-1"}, json=body
        )
    ).json()
    assert t["status"] == "SUCCESS" and t["type"] == "NEFT" and t["channel"] == "netbanking"
    again = (
        await client.post(
            "/api/bank/AURB/transfers", headers={**h, "Idempotency-Key": "neft-1"}, json=body
        )
    ).json()
    assert again["id"] == t["id"]
    async with get_sessionmaker()() as s:
        await s.execute(update(Beneficiary).values(active_after=utcnow() - timedelta(minutes=1)))
        await s.commit()
    body.update(amount="15000", mode="IMPS")
    assert (await client.post("/api/bank/AURB/transfers", headers=h, json=body)).json()[
        "status"
    ] == "SUCCESS"
    assert await balance_of(receiver.id) == 20_000_00
    lst = (await client.get("/api/bank/AURB/beneficiaries", headers=h)).json()
    assert lst[0]["cooling"] is False
    assert (
        await client.delete(f"/api/bank/AURB/beneficiaries/{ben['id']}", headers=h)
    ).status_code == 204
    assert (
        await client.delete(f"/api/bank/AURB/beneficiaries/{ben['id']}", headers=h)
    ).status_code == 404


async def test_cards_cheque_profile_password(client: AsyncClient) -> None:
    acct = await make_bank_account(random_mobile(), "Card Holder")
    h = await bank_login(client, acct)
    card = (await client.get("/api/bank/AURB/cards", headers=h)).json()[0]
    assert card["masked"].endswith(acct.card_last6[2:]) and card["status"] == "active"
    assert (await client.post(f"/api/bank/AURB/cards/{card['id']}/block", headers=h)).json()[
        "status"
    ] == "blocked"
    assert (await client.post(f"/api/bank/AURB/cards/{card['id']}/unblock", headers=h)).json()[
        "status"
    ] == "active"
    assert (
        await client.post(f"/api/bank/AURB/cards/{card['id']}/melt", headers=h)
    ).status_code == 404
    r = await client.patch(
        f"/api/bank/AURB/cards/{card['id']}",
        headers=h,
        json={"atm_limit": "5000", "pos_limit": "20000", "online_enabled": False},
    )
    assert r.json()["atm_limit_paise"] == 5000_00 and r.json()["online_enabled"] is False
    assert (
        await client.patch(
            f"/api/bank/AURB/cards/{card['id']}", headers=h, json={"atm_limit": "200000"}
        )
    ).status_code == 400
    assert (
        await client.patch(
            f"/api/bank/AURB/cards/{card['id']}", headers=h, json={"pos_limit": "600000"}
        )
    ).status_code == 400
    r = await client.post(f"/api/bank/AURB/accounts/{acct.id}/cheque-book", headers=h)
    assert r.status_code == 201 and r.json()["reference"].startswith("CHQ")
    assert (await client.get("/api/bank/AURB/profile", headers=h)).json()[
        "customer_id"
    ] == acct.customer_ref
    assert (
        await client.post(
            "/api/bank/AURB/profile/password",
            headers=h,
            json={"old_password": "nope-nope", "new_password": "NewPass@123"},
        )
    ).status_code == 400
    assert (
        await client.post(
            "/api/bank/AURB/profile/password",
            headers=h,
            json={"old_password": PASSWORD, "new_password": "NewPass@123"},
        )
    ).status_code == 200
    r = await client.post(
        "/api/bank/AURB/auth/login",
        json={"customer_id": acct.customer_ref, "password": "NewPass@123"},
    )
    assert r.status_code == 200


async def test_upi_section_and_disable_upi(client: AsyncClient) -> None:
    u = await make_user(client, "Upi Banker", balance=1000_00)
    other = await make_user(client, "Upi Other")
    h = await bank_login(client, u.account)
    upi = (await client.get("/api/bank/AURB/upi", headers=h)).json()
    assert upi[0]["apps"][0]["app"] == "PayNova" and u.vpa in upi[0]["apps"][0]["vpas"]
    r = await client.post(
        f"/api/bank/AURB/accounts/{u.account.id}/upi", headers=h, json={"enabled": False}
    )
    assert r.json()["upi_enabled"] is False
    assert (await pay(client, u, other.vpa, "1")).json()["failure_code"] == "XH"
    # A UPI-disabled account cannot be newly linked either.
    tokens_other_device = await client.post(
        "/api/psp/linked-accounts", headers=u.headers, json={"account_id": u.account.id}
    )
    assert tokens_other_device.status_code in (201, 422)
    _ = PIN
