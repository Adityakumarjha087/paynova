"""Strict double-entry ledger.

Every money movement is one JournalEntry whose lines sum to zero, written in the caller's DB
transaction. Account rows are locked with SELECT ... FOR UPDATE in a deterministic (id) order
so concurrent postings serialise instead of deadlocking, and the cached balance is updated in
the same transaction as the lines. A deferred constraint trigger (see migration 0001) rejects
any commit where an entry does not balance, and a CHECK constraint rejects overdrafts.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import PaymentError
from app.models import Account, AccountStatus, JournalEntry, JournalLine, utcnow


@dataclass(frozen=True)
class Leg:
    account_id: uuid.UUID
    amount_paise: int  # positive = credit to the account, negative = debit


class UnbalancedEntry(ValueError):
    pass


async def lock_accounts(
    session: AsyncSession, ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, Account]:
    """Lock the given accounts FOR UPDATE in id order and return them by id."""
    unique = sorted(set(ids))
    rows = (
        (
            await session.execute(
                select(Account)
                .where(Account.id.in_(unique))
                .order_by(Account.id)
                .with_for_update(of=Account)
                # Refresh rows already in the identity map: a stale cached balance read
                # before the lock would otherwise cause a lost update.
                .execution_options(populate_existing=True)
            )
        )
        .unique()
        .scalars()
        .all()
    )
    found = {a.id: a for a in rows}
    missing = [i for i in unique if i not in found]
    if missing:
        raise LookupError(f"accounts not found: {missing}")
    return found


async def post(
    session: AsyncSession,
    legs: Sequence[Leg],
    *,
    kind: str,
    narration: str,
    txn_id: uuid.UUID | None = None,
    at: datetime | None = None,
    check_status: bool = True,
) -> JournalEntry:
    """Post a balanced journal entry. Raises PaymentError U30 on overdraft, YE on frozen
    accounts (debit side), UnbalancedEntry if the legs do not sum to zero."""
    if len(legs) < 2:
        raise UnbalancedEntry("a journal entry needs at least two legs")
    if any(leg.amount_paise == 0 for leg in legs):
        raise UnbalancedEntry("zero-amount legs are not allowed")
    if sum(leg.amount_paise for leg in legs) != 0:
        raise UnbalancedEntry("journal entry does not balance")

    accounts = await lock_accounts(session, [leg.account_id for leg in legs])
    when = at or utcnow()
    entry = JournalEntry(txn_id=txn_id, kind=kind, narration=narration[:255], created_at=when)
    session.add(entry)
    await session.flush()
    for leg in legs:
        acct = accounts[leg.account_id]
        if check_status and leg.amount_paise < 0 and acct.status != AccountStatus.active:
            raise PaymentError("YE")
        new_balance = acct.balance_paise + leg.amount_paise
        if new_balance < 0 and not acct.allow_negative:
            raise PaymentError("U30")
        acct.balance_paise = new_balance
        session.add(
            JournalLine(
                entry_id=entry.id,
                account_id=acct.id,
                amount_paise=leg.amount_paise,
                balance_after_paise=new_balance,
                created_at=when,
            )
        )
    await session.flush()
    return entry


def transfer_legs(debit: uuid.UUID, credit: uuid.UUID, amount_paise: int) -> list[Leg]:
    if amount_paise <= 0:
        raise UnbalancedEntry("amount must be positive")
    return [Leg(debit, -amount_paise), Leg(credit, amount_paise)]


async def ledger_balance(session: AsyncSession, account_id: uuid.UUID) -> int:
    """Authoritative balance recomputed from the journal."""
    total = await session.scalar(
        select(func.coalesce(func.sum(JournalLine.amount_paise), 0)).where(
            JournalLine.account_id == account_id
        )
    )
    return int(total or 0)


async def check_invariants(session: AsyncSession) -> dict[str, int]:
    """Global ledger health: all lines sum to zero, every entry balances, cached balances match
    the journal, and no non-system account is negative. Returns counts of violations."""
    total = int(
        await session.scalar(select(func.coalesce(func.sum(JournalLine.amount_paise), 0))) or 0
    )
    unbalanced = await session.scalar(
        select(func.count()).select_from(
            select(JournalLine.entry_id)
            .group_by(JournalLine.entry_id)
            .having(func.sum(JournalLine.amount_paise) != 0)
            .subquery()
        )
    )
    sums = (
        select(
            JournalLine.account_id.label("aid"),
            func.sum(JournalLine.amount_paise).label("s"),
        )
        .group_by(JournalLine.account_id)
        .subquery()
    )
    drift = await session.scalar(
        select(func.count())
        .select_from(Account)
        .outerjoin(sums, sums.c.aid == Account.id)
        .where(Account.balance_paise != func.coalesce(sums.c.s, 0))
    )
    negative = await session.scalar(
        select(func.count())
        .select_from(Account)
        .where(Account.balance_paise < 0, Account.allow_negative.is_(False))
    )
    return {
        "sum_of_all_lines": total,
        "unbalanced_entries": int(unbalanced or 0),
        "balance_drift_accounts": int(drift or 0),
        "negative_customer_accounts": int(negative or 0),
    }
