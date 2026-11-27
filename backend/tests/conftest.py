"""Test fixtures. Integration tests run against a real Postgres at TEST_DATABASE_URL
(default: the docker-compose database's ``paynova_test`` DB on port 21110)."""

from __future__ import annotations

import os
import secrets
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

os.environ.setdefault(
    "TEST_DATABASE_URL", "postgresql+asyncpg://paynova:paynova@localhost:21110/paynova_test"
)
os.environ.update(
    {
        "DATABASE_URL": os.environ["TEST_DATABASE_URL"],
        "ENVIRONMENT": "test",
        "RATE_LIMIT_ENABLED": "false",
        "LOG_LEVEL": "WARNING",
        "DEMO_MODE": "true",
        "SCHEDULER_ENABLED": "false",
        "GATEWAY_PROVIDER": "demo",
        "LLM_PROVIDER": "fake",
        "REDIS_URL": "",
    }
)

import pytest
from alembic.config import Config
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

from alembic import command
from app.bank.service import CASH, SETTLEMENT, create_system_accounts, deposit, open_account
from app.bootstrap import ensure_platform
from app.config import get_settings
from app.db import Base, dispose_engine, get_sessionmaker
from app.main import create_app
from app.models import Account, AccountType, Bank, BankCustomer, DebitCard, Role, StaffUser
from app.security import hash_secret

PIN = "1234"
PASSWORD = "Demo@1234"


@pytest.fixture(scope="session", autouse=True)
def migrated_db() -> None:
    here = os.path.dirname(__file__)
    cfg = Config(os.path.join(here, "..", "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(here, "..", "alembic"))
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")


async def _truncate() -> None:
    tables = ", ".join(t.name for t in Base.metadata.sorted_tables)
    async with get_sessionmaker()() as s:
        await s.execute(text(f"TRUNCATE {tables} CASCADE"))
        await s.commit()


@pytest.fixture(autouse=True)
async def clean_db(migrated_db: None) -> AsyncIterator[None]:
    await _truncate()
    async with get_sessionmaker()() as s:
        await ensure_platform(s)
        for code, name in (
            ("AURB", "Aurora Bank"),
            ("MERB", "Meridian Bank"),
            ("KAVB", "Kaveri Co-operative Bank"),
        ):
            b = Bank(
                code=code,
                name=name,
                short_name=name.split()[0],
                ifsc_prefix=code,
                theme=code.lower(),
            )
            s.add(b)
            await s.flush()
            await create_system_accounts(s, b, [SETTLEMENT, CASH])
        await s.commit()
    get_settings.cache_clear()
    yield


@pytest.fixture(scope="session", autouse=True)
async def _dispose() -> AsyncIterator[None]:
    yield
    await dispose_engine()


@pytest.fixture
async def client() -> AsyncIterator[AsyncClient]:
    app = create_app()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


@pytest.fixture
def settings(monkeypatch: pytest.MonkeyPatch):  # type: ignore[no-untyped-def]
    """Mutable settings for a single test (restored afterwards)."""
    s = get_settings()

    def set_(**kw: Any) -> None:
        for k, v in kw.items():
            monkeypatch.setattr(s, k, v)

    return set_


def random_mobile() -> str:
    return "9" + "".join(str(secrets.randbelow(10)) for _ in range(9))


@dataclass
class BankAcct:
    id: str
    account_number: str
    ifsc: str
    customer_ref: str
    customer_id: str
    card_last6: str
    card_expiry: str
    bank_code: str


async def make_bank_account(
    mobile: str,
    name: str,
    bank_code: str = "AURB",
    balance: int = 100_000_00,
    account_type: AccountType = AccountType.savings,
) -> BankAcct:
    async with get_sessionmaker()() as s:
        from sqlalchemy import select

        bank = await s.scalar(select(Bank).where(Bank.code == bank_code))
        assert bank is not None
        ref = f"{bank_code}{secrets.randbelow(900000) + 100000}"
        cust = BankCustomer(
            bank_id=bank.id,
            customer_ref=ref,
            full_name=name,
            mobile=mobile,
            password_hash=hash_secret(PASSWORD),
        )
        s.add(cust)
        await s.flush()
        await s.refresh(cust)
        acct = await open_account(s, bank, cust, account_type)
        card = DebitCard(
            account_id=acct.id, last6=f"{secrets.randbelow(10**6):06d}", expiry="12/30"
        )
        s.add(card)
        await s.flush()
        await s.refresh(acct)
        if balance:
            await deposit(s, acct, balance, "Opening balance")
        await s.commit()
        return BankAcct(
            str(acct.id),
            acct.account_number,
            acct.ifsc,
            ref,
            str(cust.id),
            card.last6,
            card.expiry,
            bank_code,
        )


@dataclass
class User:
    mobile: str
    name: str
    handle: str
    tokens: dict[str, Any]
    linked_id: str
    account: BankAcct
    extra: dict[str, Any] = field(default_factory=dict)

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.tokens['access_token']}"}

    @property
    def vpa(self) -> str:
        return f"{self.handle}@paynova"


async def login_psp(client: AsyncClient, mobile: str, device: str | None = None) -> dict[str, Any]:
    r = await client.post("/api/psp/auth/otp", json={"mobile": mobile})
    assert r.status_code == 200, r.text
    ch = r.json()
    r = await client.post(
        "/api/psp/auth/verify",
        json={
            "mobile": mobile,
            "challenge_id": ch["challenge_id"],
            "otp": ch["dev_otp"],
            "device_id": device or f"device-{mobile}-abc",
        },
    )
    assert r.status_code == 200, r.text
    return r.json()


async def make_user(
    client: AsyncClient,
    name: str = "Test User",
    handle: str | None = None,
    bank_code: str = "AURB",
    balance: int = 100_000_00,
    settle_device: bool = True,
) -> User:
    mobile = random_mobile()
    handle = handle or f"u{uuid.uuid4().hex[:8]}"
    acct = await make_bank_account(mobile, name, bank_code, balance)
    tokens = await login_psp(client, mobile)
    h = {"Authorization": f"Bearer {tokens['access_token']}"}
    r = await client.patch("/api/psp/me", json={"full_name": name, "handle": handle}, headers=h)
    assert r.status_code == 200, r.text
    r = await client.post("/api/psp/linked-accounts", json={"account_id": acct.id}, headers=h)
    assert r.status_code == 201, r.text
    linked_id = r.json()["id"]
    ch = (await client.post(f"/api/psp/linked-accounts/{linked_id}/pin/otp", headers=h)).json()
    r = await client.post(
        f"/api/psp/linked-accounts/{linked_id}/pin",
        headers=h,
        json={
            "challenge_id": ch["challenge_id"],
            "otp": ch["dev_otp"],
            "card_last6": acct.card_last6,
            "expiry": acct.card_expiry,
            "pin": PIN,
        },
    )
    assert r.status_code == 200, r.text
    if settle_device:
        await age_device(mobile)
    return User(mobile, name, handle, tokens, linked_id, acct)


async def age_device(mobile: str, hours: int = 48) -> None:
    """Move the device binding into the past so the new-device cooling limit does not apply."""
    async with get_sessionmaker()() as s:
        await s.execute(
            text(
                "UPDATE psp_users SET device_bound_at = now() - make_interval(hours => :h) WHERE mobile = :m"
            ),
            {"h": hours, "m": mobile},
        )
        await s.commit()


async def pay(
    client: AsyncClient,
    payer: User,
    payee_vpa: str,
    amount: str = "100.00",
    *,
    key: str | None = None,
    pin: str = PIN,
    note: str | None = "Lunch",
) -> Any:
    headers = dict(payer.headers)
    if key:
        headers["Idempotency-Key"] = key
    return await client.post(
        "/api/psp/payments",
        headers=headers,
        json={
            "payee": {"type": "vpa", "vpa": payee_vpa},
            "amount": amount,
            "note": note,
            "linked_account_id": payer.linked_id,
            "pin": pin,
        },
    )


async def balance_of(account_id: str) -> int:
    async with get_sessionmaker()() as s:
        acct = await s.get(Account, uuid.UUID(account_id))
        assert acct is not None
        return acct.balance_paise


async def make_staff(
    role: Role = Role.bank_staff, bank_code: str | None = "AURB"
) -> tuple[str, str]:
    email = f"staff-{uuid.uuid4().hex[:6]}@paynova.demo"
    async with get_sessionmaker()() as s:
        from sqlalchemy import select

        bank_id = None
        if bank_code:
            bank_id = await s.scalar(select(Bank.id).where(Bank.code == bank_code))
        s.add(
            StaffUser(
                email=email,
                full_name="Staff",
                password_hash=hash_secret("Staff@1234"),
                role=role,
                bank_id=bank_id,
            )
        )
        await s.commit()
    return email, "Staff@1234"


async def staff_headers(
    client: AsyncClient, role: Role = Role.bank_staff, bank_code: str | None = "AURB"
) -> dict[str, str]:
    email, pw = await make_staff(role, bank_code)
    r = await client.post("/api/staff/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def bank_login(client: AsyncClient, acct: BankAcct) -> dict[str, str]:
    code = acct.bank_code
    r = await client.post(
        f"/api/bank/{code}/auth/login",
        json={"customer_id": acct.customer_ref, "password": PASSWORD},
    )
    assert r.status_code == 200, r.text
    ch = r.json()
    r = await client.post(
        f"/api/bank/{code}/auth/verify",
        json={"challenge_id": ch["challenge_id"], "otp": ch["dev_otp"]},
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}
