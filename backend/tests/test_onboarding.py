from __future__ import annotations

from httpx import AsyncClient

from .conftest import PIN, login_psp, make_bank_account, make_user, random_mobile


async def test_full_onboarding_flow(client: AsyncClient) -> None:
    mobile = random_mobile()
    aur = await make_bank_account(mobile, "Neha Verma", "AURB", 50_000_00)
    kav = await make_bank_account(mobile, "Neha Verma", "KAVB", 20_000_00)
    r = await client.post("/api/psp/auth/otp", json={"mobile": mobile})
    ch = r.json()
    assert ch["dev_otp"] == "123456"
    r = await client.post(
        "/api/psp/auth/verify",
        json={
            "mobile": mobile,
            "challenge_id": ch["challenge_id"],
            "otp": "123456",
            "device_id": "browser-xyz-1",
        },
    )
    assert r.status_code == 200
    tokens = r.json()
    assert tokens["new_user"] is True
    h = {"Authorization": f"Bearer {tokens['access_token']}"}

    me = (await client.get("/api/psp/me", headers=h)).json()
    assert me["onboarded"] is False
    assert me["vpas"][0]["handle"] == f"{mobile}@paynova"

    r = await client.get("/api/psp/vpas/available", params={"handle": "neha.v"}, headers=h)
    assert r.json()["available"] is True
    r = await client.patch(
        "/api/psp/me", json={"full_name": "Neha Verma", "handle": "neha.v"}, headers=h
    )
    assert r.status_code == 200
    assert {v["handle"] for v in r.json()["vpas"]} == {f"{mobile}@paynova", "neha.v@paynova"}
    r = await client.get("/api/psp/vpas/available", params={"handle": "neha.v"}, headers=h)
    assert r.json() == {
        "handle": "neha.v@paynova",
        "available": False,
        "reason": "This UPI ID is already taken",
    }

    banks = (await client.get("/api/psp/banks", headers=h)).json()
    assert [b["code"] for b in banks] == ["AURB", "KAVB", "MERB"]
    found = (await client.get("/api/psp/banks/AURB/discover", headers=h)).json()
    assert (
        len(found) == 1
        and found[0]["id"] == aur.id
        and found[0]["account_number"].startswith("XXXX")
    )
    assert (await client.get("/api/psp/banks/MERB/discover", headers=h)).json() == []

    la = (
        await client.post("/api/psp/linked-accounts", json={"account_id": aur.id}, headers=h)
    ).json()
    assert la["is_primary"] is True and la["pin_set"] is False
    la2 = (
        await client.post("/api/psp/linked-accounts", json={"account_id": kav.id}, headers=h)
    ).json()
    assert la2["is_primary"] is False
    # linking twice is idempotent
    again = await client.post("/api/psp/linked-accounts", json={"account_id": aur.id}, headers=h)
    assert again.json()["id"] == la["id"]

    ch = (await client.post(f"/api/psp/linked-accounts/{la['id']}/pin/otp", headers=h)).json()
    bad = await client.post(
        f"/api/psp/linked-accounts/{la['id']}/pin",
        headers=h,
        json={
            "challenge_id": ch["challenge_id"],
            "otp": "123456",
            "card_last6": "000000" if aur.card_last6 != "000000" else "111111",
            "expiry": aur.card_expiry,
            "pin": "123456",
        },
    )
    assert bad.status_code == 400 and "card" in bad.json()["error"]["message"].lower()
    ch = (await client.post(f"/api/psp/linked-accounts/{la['id']}/pin/otp", headers=h)).json()
    ok = await client.post(
        f"/api/psp/linked-accounts/{la['id']}/pin",
        headers=h,
        json={
            "challenge_id": ch["challenge_id"],
            "otp": "123456",
            "card_last6": aur.card_last6,
            "expiry": aur.card_expiry,
            "pin": "123456",
        },
    )
    assert ok.status_code == 200 and ok.json()["pin_set"] is True
    assert "pin" not in ok.text.replace("pin_set", "").replace("pin_locked_until", "")

    r = await client.post(
        f"/api/psp/linked-accounts/{la['id']}/balance", headers=h, json={"pin": "123456"}
    )
    assert r.json()["balance_paise"] == 50_000_00

    r = await client.post(f"/api/psp/linked-accounts/{la2['id']}/primary", headers=h)
    assert r.json()["is_primary"] is True
    me = (await client.get("/api/psp/me", headers=h)).json()
    assert [x["is_primary"] for x in me["linked_accounts"]] == [False, True]


async def test_otp_wrong_code_and_attempt_limit(client: AsyncClient) -> None:
    mobile = random_mobile()
    ch = (await client.post("/api/psp/auth/otp", json={"mobile": mobile})).json()
    body = {
        "mobile": mobile,
        "challenge_id": ch["challenge_id"],
        "otp": "000000",
        "device_id": "dev-12345678",
    }
    for _ in range(5):
        r = await client.post("/api/psp/auth/verify", json=body)
        assert r.status_code == 400 and r.json()["error"]["code"] == "otp_invalid"
    body["otp"] = "123456"
    r = await client.post("/api/psp/auth/verify", json=body)
    assert "Too many" in r.json()["error"]["message"]


async def test_otp_cannot_be_reused_or_used_for_other_mobile(client: AsyncClient) -> None:
    mobile = random_mobile()
    ch = (await client.post("/api/psp/auth/otp", json={"mobile": mobile})).json()
    other = await client.post(
        "/api/psp/auth/verify",
        json={
            "mobile": random_mobile(),
            "challenge_id": ch["challenge_id"],
            "otp": "123456",
            "device_id": "dev-12345678",
        },
    )
    assert other.status_code == 400
    body = {
        "mobile": mobile,
        "challenge_id": ch["challenge_id"],
        "otp": "123456",
        "device_id": "dev-12345678",
    }
    assert (await client.post("/api/psp/auth/verify", json=body)).status_code == 200
    r = await client.post("/api/psp/auth/verify", json=body)
    assert r.json()["error"]["message"] == "OTP already used"


async def test_invalid_mobile_rejected(client: AsyncClient) -> None:
    for m in ["12345", "5123456789", "98765abcde"]:
        r = await client.post("/api/psp/auth/otp", json={"mobile": m})
        assert r.status_code == 422


async def test_device_rebinding_starts_cooling(client: AsyncClient) -> None:
    u = await make_user(client, "Cool Down")
    tokens = await login_psp(client, u.mobile, device="another-device-999")
    assert tokens["new_user"] is False
    h = {"Authorization": f"Bearer {tokens['access_token']}"}
    limits = (await client.get("/api/psp/limits", headers=h)).json()
    assert limits["new_device_cooling_until"] is not None


async def test_cannot_link_someone_elses_account(client: AsyncClient) -> None:
    u = await make_user(client, "Linker")
    stranger = await make_bank_account(random_mobile(), "Stranger")
    r = await client.post(
        "/api/psp/linked-accounts", json={"account_id": stranger.id}, headers=u.headers
    )
    assert r.status_code == 404


async def test_vpa_management(client: AsyncClient) -> None:
    u = await make_user(client, "Vpa Owner", handle="vpaowner")
    for bad in ["ab", "admin", "has space", "-start", "1234567890"]:
        r = await client.get("/api/psp/vpas/available", params={"handle": bad}, headers=u.headers)
        assert r.json()["available"] is False, bad
    r = await client.post("/api/psp/vpas", json={"handle": "second.id"}, headers=u.headers)
    assert r.status_code == 201
    vid = r.json()["id"]
    assert (
        await client.post("/api/psp/vpas", json={"handle": "second.id"}, headers=u.headers)
    ).status_code == 409
    r = await client.post(f"/api/psp/vpas/{vid}/primary", headers=u.headers)
    assert r.json()["is_primary"] is True
    r = await client.post(
        f"/api/psp/vpas/{vid}/status", params={"active": "false"}, headers=u.headers
    )
    assert r.status_code == 400
    me = (await client.get("/api/psp/me", headers=u.headers)).json()
    old = next(v for v in me["vpas"] if v["handle"] == "vpaowner@paynova")
    r = await client.post(
        f"/api/psp/vpas/{old['id']}/status", params={"active": "false"}, headers=u.headers
    )
    assert r.json()["status"] == "disabled"
    assert (await client.delete(f"/api/psp/vpas/{vid}", headers=u.headers)).status_code == 400
    assert (await client.delete(f"/api/psp/vpas/{old['id']}", headers=u.headers)).status_code == 204
    mobile_vpa = next(v for v in me["vpas"] if v["is_mobile"])
    assert (
        await client.delete(f"/api/psp/vpas/{mobile_vpa['id']}", headers=u.headers)
    ).status_code == 400
    for h in ["a1x", "b2x", "c3x"]:
        await client.post("/api/psp/vpas", json={"handle": h}, headers=u.headers)
    r = await client.post("/api/psp/vpas", json={"handle": "toomany"}, headers=u.headers)
    assert r.status_code == 400


async def test_pin_lockout_after_three_wrong_attempts(client: AsyncClient) -> None:
    u = await make_user(client, "Lock Me")
    url = f"/api/psp/linked-accounts/{u.linked_id}/balance"
    r1 = await client.post(url, headers=u.headers, json={"pin": "9999"})
    assert (
        r1.json()["error"]["code"] == "ZM"
        and r1.json()["error"]["details"]["attempts_remaining"] == 2
    )
    await client.post(url, headers=u.headers, json={"pin": "9999"})
    r3 = await client.post(url, headers=u.headers, json={"pin": "9999"})
    assert r3.status_code == 423 and r3.json()["error"]["code"] == "Z6"
    # Even the right PIN is refused while locked.
    r4 = await client.post(url, headers=u.headers, json={"pin": PIN})
    assert r4.json()["error"]["code"] == "Z6"


async def test_successful_pin_resets_attempt_counter(client: AsyncClient) -> None:
    u = await make_user(client, "Reset Counter")
    url = f"/api/psp/linked-accounts/{u.linked_id}/balance"
    await client.post(url, headers=u.headers, json={"pin": "9999"})
    await client.post(url, headers=u.headers, json={"pin": "9999"})
    assert (await client.post(url, headers=u.headers, json={"pin": PIN})).status_code == 200
    r = await client.post(url, headers=u.headers, json={"pin": "9999"})
    assert r.json()["error"]["details"]["attempts_remaining"] == 2


async def test_change_pin(client: AsyncClient) -> None:
    u = await make_user(client, "Changer")
    url = f"/api/psp/linked-accounts/{u.linked_id}/pin/change"
    r = await client.post(url, headers=u.headers, json={"old_pin": "0000", "new_pin": "654321"})
    assert r.json()["error"]["code"] == "ZM"
    r = await client.post(url, headers=u.headers, json={"old_pin": PIN, "new_pin": "654321"})
    assert r.status_code == 200
    bal = await client.post(
        f"/api/psp/linked-accounts/{u.linked_id}/balance", headers=u.headers, json={"pin": "654321"}
    )
    assert bal.status_code == 200


async def test_pin_format_validation(client: AsyncClient) -> None:
    u = await make_user(client, "Formatter")
    for pin in ["12", "12345", "abcd", "1234567"]:
        r = await client.post(
            f"/api/psp/linked-accounts/{u.linked_id}/balance", headers=u.headers, json={"pin": pin}
        )
        assert r.status_code == 422


async def test_unlink_moves_primary(client: AsyncClient) -> None:
    u = await make_user(client, "Unlinker")
    second = await make_bank_account(u.mobile, u.name, "MERB")
    la2 = (
        await client.post(
            "/api/psp/linked-accounts", json={"account_id": second.id}, headers=u.headers
        )
    ).json()
    assert (
        await client.delete(f"/api/psp/linked-accounts/{u.linked_id}", headers=u.headers)
    ).status_code == 204
    accts = (await client.get("/api/psp/linked-accounts", headers=u.headers)).json()
    assert [a["id"] for a in accts] == [la2["id"]] and accts[0]["is_primary"] is True


async def test_pin_not_set_returns_zn(client: AsyncClient) -> None:
    u = await make_user(client, "No Pin")
    second = await make_bank_account(u.mobile, u.name, "MERB")
    la2 = (
        await client.post(
            "/api/psp/linked-accounts", json={"account_id": second.id}, headers=u.headers
        )
    ).json()
    r = await client.post(
        f"/api/psp/linked-accounts/{la2['id']}/balance", headers=u.headers, json={"pin": PIN}
    )
    assert r.json()["error"]["code"] == "ZN"
