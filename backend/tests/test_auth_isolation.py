"""Auth edge cases and tenant isolation (IDOR) across all audiences."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import jwt
from httpx import AsyncClient

from app.config import get_settings
from app.models import Role

from .conftest import (
    PIN,
    bank_login,
    login_psp,
    make_bank_account,
    make_user,
    pay,
    random_mobile,
    staff_headers,
)


async def test_missing_invalid_and_expired_tokens(client: AsyncClient) -> None:
    assert (await client.get("/api/psp/me")).status_code == 401
    r = await client.get("/api/psp/me", headers={"Authorization": "Bearer nope"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "unauthorized"
    s = get_settings()
    expired = jwt.encode(
        {
            "sub": "00000000-0000-0000-0000-000000000000",
            "kind": "psp",
            "type": "access",
            "exp": datetime.now(UTC) - timedelta(minutes=1),
        },
        s.jwt_secret,
        algorithm="HS256",
    )
    assert (
        await client.get("/api/psp/me", headers={"Authorization": f"Bearer {expired}"})
    ).status_code == 401
    forged = jwt.encode(
        {"sub": "x", "kind": "psp", "type": "access"},
        "wrong-secret-wrong-secret-123456",
        algorithm="HS256",
    )
    assert (
        await client.get("/api/psp/me", headers={"Authorization": f"Bearer {forged}"})
    ).status_code == 401
    ghost = jwt.encode(
        {
            "sub": "00000000-0000-0000-0000-000000000000",
            "kind": "psp",
            "type": "access",
            "exp": datetime.now(UTC) + timedelta(minutes=5),
        },
        s.jwt_secret,
        algorithm="HS256",
    )
    assert (
        await client.get("/api/psp/me", headers={"Authorization": f"Bearer {ghost}"})
    ).status_code == 401


async def test_refresh_rotation_and_reuse_detection(client: AsyncClient) -> None:
    tokens = await login_psp(client, random_mobile())
    r1 = await client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert r1.status_code == 200
    new = r1.json()
    assert new["refresh_token"] != tokens["refresh_token"]
    assert (
        await client.get("/api/psp/me", headers={"Authorization": f"Bearer {new['access_token']}"})
    ).status_code == 200
    # Replaying the old (rotated) token revokes the whole family, including the new token.
    replay = await client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert replay.status_code == 401
    assert (
        await client.post("/api/auth/refresh", json={"refresh_token": new["refresh_token"]})
    ).status_code == 401
    assert (
        await client.post("/api/auth/refresh", json={"refresh_token": "x" * 40})
    ).status_code == 401


async def test_logout_revokes_refresh_token(client: AsyncClient) -> None:
    tokens = await login_psp(client, random_mobile())
    assert (
        await client.post("/api/auth/logout", json={"refresh_token": tokens["refresh_token"]})
    ).status_code == 204
    assert (
        await client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    ).status_code == 401


async def test_refresh_for_bank_and_staff_sessions(client: AsyncClient) -> None:
    acct = await make_bank_account(random_mobile(), "Refresh Customer")
    r = await client.post(
        "/api/bank/AURB/auth/login",
        json={"customer_id": acct.customer_ref, "password": "Demo@1234"},
    )
    ch = r.json()
    t = (
        await client.post(
            "/api/bank/AURB/auth/verify",
            json={"challenge_id": ch["challenge_id"], "otp": ch["dev_otp"]},
        )
    ).json()
    r = await client.post("/api/auth/refresh", json={"refresh_token": t["refresh_token"]})
    assert r.status_code == 200
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert (await client.get("/api/bank/AURB/me", headers=h)).status_code == 200
    from .conftest import make_staff

    email, pw = await make_staff(Role.platform_admin, None)
    st = (await client.post("/api/staff/auth/login", json={"email": email, "password": pw})).json()
    r = await client.post("/api/auth/refresh", json={"refresh_token": st["refresh_token"]})
    assert r.status_code == 200
    assert (
        await client.get(
            "/api/ops/metrics", headers={"Authorization": f"Bearer {r.json()['access_token']}"}
        )
    ).status_code == 200


async def test_user_cannot_see_or_use_another_users_data(client: AsyncClient) -> None:
    a = await make_user(client, "Alice", balance=1000_00)
    b = await make_user(client, "Bob", balance=1000_00)
    c = await make_user(client, "Carol", balance=0)
    t = (await pay(client, a, c.vpa, "10")).json()
    # Bob cannot read Alice's transaction, dispute it, or see it in his history.
    assert (
        await client.get(f"/api/psp/transactions/{t['id']}", headers=b.headers)
    ).status_code == 404
    assert (
        await client.post(
            f"/api/psp/transactions/{t['id']}/dispute", headers=b.headers, json={"reason": "fraud"}
        )
    ).status_code == 404
    assert (await client.get("/api/psp/transactions", headers=b.headers)).json()["total"] == 0
    # Bob cannot pay from, check balance of, set PIN on, or remove Alice's linked account.
    r = await client.post(
        "/api/psp/payments",
        headers=b.headers,
        json={
            "payee": {"type": "vpa", "vpa": c.vpa},
            "amount": 1,
            "linked_account_id": a.linked_id,
            "pin": PIN,
        },
    )
    assert r.status_code == 404
    assert (
        await client.post(
            f"/api/psp/linked-accounts/{a.linked_id}/balance", headers=b.headers, json={"pin": PIN}
        )
    ).status_code == 404
    assert (
        await client.post(f"/api/psp/linked-accounts/{a.linked_id}/pin/otp", headers=b.headers)
    ).status_code == 404
    assert (
        await client.delete(f"/api/psp/linked-accounts/{a.linked_id}", headers=b.headers)
    ).status_code == 404
    me_a = (await client.get("/api/psp/me", headers=a.headers)).json()
    vid = me_a["vpas"][0]["id"]
    assert (await client.post(f"/api/psp/vpas/{vid}/primary", headers=b.headers)).status_code == 404
    # Bob cannot discover Alice's accounts (discovery is by the caller's own mobile).
    found = (
        await client.get(f"/api/psp/banks/{a.account.bank_code}/discover", headers=b.headers)
    ).json()
    assert a.account.id not in {x["id"] for x in found}


async def test_tokens_are_audience_bound(client: AsyncClient) -> None:
    u = await make_user(client, "Audience")
    assert (await client.get("/api/bank/AURB/me", headers=u.headers)).status_code == 403
    assert (await client.get("/api/staff/me", headers=u.headers)).status_code == 403
    h = await bank_login(client, u.account)
    assert (await client.get("/api/psp/me", headers=h)).status_code == 403
    # A session at Aurora Bank does not work at Meridian Bank's portal.
    assert (await client.get("/api/bank/MERB/me", headers=h)).status_code == 403


async def test_bank_customer_cannot_access_other_customers_accounts(client: AsyncClient) -> None:
    mine = await make_bank_account(random_mobile(), "Mine")
    theirs = await make_bank_account(random_mobile(), "Theirs")
    h = await bank_login(client, mine)
    assert (
        await client.get(f"/api/bank/AURB/accounts/{theirs.id}/statement", headers=h)
    ).status_code == 404
    assert (
        await client.post(
            f"/api/bank/AURB/accounts/{theirs.id}/upi", headers=h, json={"enabled": False}
        )
    ).status_code == 404
    th = await bank_login(client, theirs)
    card = (await client.get("/api/bank/AURB/cards", headers=th)).json()[0]
    assert (
        await client.post(f"/api/bank/AURB/cards/{card['id']}/block", headers=h)
    ).status_code == 404


async def test_staff_scoped_to_own_bank_and_ops_requires_admin(client: AsyncClient) -> None:
    aur = await make_bank_account(random_mobile(), "Aurora Cust", "AURB")
    mer = await make_bank_account(random_mobile(), "Meridian Cust", "MERB")
    h = await staff_headers(client, Role.bank_staff, "AURB")
    names = {c["full_name"] for c in (await client.get("/api/staff/customers", headers=h)).json()}
    assert "Aurora Cust" in names and "Meridian Cust" not in names
    assert (
        await client.get(f"/api/staff/customers/{mer.customer_id}", headers=h)
    ).status_code == 404
    assert (await client.post(f"/api/staff/accounts/{mer.id}/freeze", headers=h)).status_code == 404
    assert (
        await client.post(f"/api/staff/accounts/{mer.id}/deposit", headers=h, json={"amount": 10})
    ).status_code == 404
    assert (await client.get("/api/ops/metrics", headers=h)).status_code == 403
    assert (
        await client.get(f"/api/staff/customers/{aur.customer_id}", headers=h)
    ).status_code == 200
    admin = await staff_headers(client, Role.platform_admin, None)
    names = {
        c["full_name"] for c in (await client.get("/api/staff/customers", headers=admin)).json()
    }
    assert {"Aurora Cust", "Meridian Cust"} <= names
    only_mer = (
        await client.get("/api/staff/customers", params={"bank_code": "MERB"}, headers=admin)
    ).json()
    assert {c["full_name"] for c in only_mer} == {"Meridian Cust"}


async def test_staff_login_failures(client: AsyncClient) -> None:
    r = await client.post(
        "/api/staff/auth/login", json={"email": "nobody@x.io", "password": "whatever"}
    )
    assert r.status_code == 401
