from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.bank.service import CASH, system_account
from app.db import get_sessionmaker
from app.errors import PaymentError
from app.ledger.service import (
    Leg,
    UnbalancedEntry,
    check_invariants,
    ledger_balance,
    post,
    transfer_legs,
)
from app.models import Account, AccountStatus, Bank, JournalEntry

from .conftest import balance_of, make_bank_account


async def _cash() -> uuid.UUID:
    async with get_sessionmaker()() as s:
        bank = await s.scalar(select(Bank).where(Bank.code == "AURB"))
        assert bank is not None
        return (await system_account(s, bank.id, CASH)).id


async def test_balanced_posting_updates_cached_balance_and_journal() -> None:
    a = await make_bank_account("9000000001", "A", balance=0)
    b = await make_bank_account("9000000002", "B", balance=0)
    cash = await _cash()
    async with get_sessionmaker()() as s:
        await post(s, [Leg(cash, -5000), Leg(uuid.UUID(a.id), 5000)], kind="test", narration="fund")
        await post(
            s, transfer_legs(uuid.UUID(a.id), uuid.UUID(b.id), 1500), kind="test", narration="xfer"
        )
        await s.commit()
        assert await ledger_balance(s, uuid.UUID(a.id)) == 3500
        assert await ledger_balance(s, uuid.UUID(b.id)) == 1500
        inv = await check_invariants(s)
    assert await balance_of(a.id) == 3500
    assert inv == {
        "sum_of_all_lines": 0,
        "unbalanced_entries": 0,
        "balance_drift_accounts": 0,
        "negative_customer_accounts": 0,
    }


@pytest.mark.parametrize(
    "legs",
    [
        [Leg(uuid.uuid4(), -100)],
        [Leg(uuid.uuid4(), -100), Leg(uuid.uuid4(), 99)],
        [Leg(uuid.uuid4(), 0), Leg(uuid.uuid4(), 0)],
    ],
)
async def test_unbalanced_entries_are_rejected(legs: list[Leg]) -> None:
    async with get_sessionmaker()() as s:
        with pytest.raises(UnbalancedEntry):
            await post(s, legs, kind="t", narration="t")


async def test_transfer_legs_require_positive_amount() -> None:
    with pytest.raises(UnbalancedEntry):
        transfer_legs(uuid.uuid4(), uuid.uuid4(), 0)


async def test_overdraft_rejected_with_u30() -> None:
    a = await make_bank_account("9000000003", "A", balance=1000)
    b = await make_bank_account("9000000004", "B", balance=0)
    async with get_sessionmaker()() as s:
        with pytest.raises(PaymentError) as e:
            await post(
                s, transfer_legs(uuid.UUID(a.id), uuid.UUID(b.id), 1001), kind="t", narration="t"
            )
        assert e.value.code == "U30"


async def test_frozen_account_cannot_be_debited() -> None:
    a = await make_bank_account("9000000005", "A", balance=1000)
    b = await make_bank_account("9000000006", "B", balance=0)
    async with get_sessionmaker()() as s:
        acct = await s.get(Account, uuid.UUID(a.id))
        assert acct is not None
        acct.status = AccountStatus.frozen
        await s.commit()
        with pytest.raises(PaymentError) as e:
            await post(
                s, transfer_legs(uuid.UUID(a.id), uuid.UUID(b.id), 10), kind="t", narration="t"
            )
        assert e.value.code == "YE"


async def test_missing_account_raises_lookup_error() -> None:
    a = await make_bank_account("9000000007", "A", balance=1000)
    async with get_sessionmaker()() as s:
        with pytest.raises(LookupError):
            await post(s, transfer_legs(uuid.UUID(a.id), uuid.uuid4(), 10), kind="t", narration="t")


async def test_database_trigger_rejects_unbalanced_commit() -> None:
    """Even code that bypasses the service cannot commit an unbalanced entry."""
    a = await make_bank_account("9000000008", "A", balance=1000)
    async with get_sessionmaker()() as s:
        entry = JournalEntry(kind="rogue", narration="bypass")
        s.add(entry)
        await s.flush()
        await s.execute(
            text(
                "INSERT INTO journal_lines (id, entry_id, account_id, amount_paise, balance_after_paise, created_at) "
                "VALUES (gen_random_uuid(), :e, :a, 500, 1500, now())"
            ),
            {"e": entry.id, "a": uuid.UUID(a.id)},
        )
        with pytest.raises(DBAPIError, match="does not balance"):
            await s.commit()


async def test_journal_lines_are_append_only() -> None:
    await make_bank_account("9000000009", "A", balance=1000)
    async with get_sessionmaker()() as s:
        with pytest.raises(DBAPIError, match="append-only"):
            await s.execute(text("UPDATE journal_lines SET amount_paise = amount_paise + 1"))
            await s.commit()


async def test_check_constraint_blocks_negative_customer_balance() -> None:
    a = await make_bank_account("9000000010", "A", balance=0)
    async with get_sessionmaker()() as s:
        with pytest.raises(DBAPIError, match="ck_accounts_no_overdraft"):
            await s.execute(
                text("UPDATE accounts SET balance_paise = -1 WHERE id = :i"), {"i": uuid.UUID(a.id)}
            )
            await s.commit()
