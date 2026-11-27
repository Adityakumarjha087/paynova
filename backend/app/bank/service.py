"""bank-core: simulated banks, customers, accounts, cards, beneficiaries and statements."""

from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.errors import NotFound
from app.ledger.service import Leg, post
from app.models import (
    Account,
    AccountStatus,
    AccountType,
    Bank,
    BankCustomer,
    JournalEntry,
    JournalLine,
    Transaction,
    TxnStatus,
    TxnType,
    utcnow,
)

INTERNAL_BANK = "PNVA"  # PayNova Payments: issues wallets, holds gateway clearing accounts
SETTLEMENT = "SETTLEMENT"
CASH = "CASH"
CARD_CLEARING = "CARD_CLEARING"
SANDBOX_PAYER = "SANDBOX_PAYER"
RAZORPAY_CLEARING = "RAZORPAY_CLEARING"


def new_ref(n: int = 12) -> str:
    """Numeric reference such as a UTR/RRN (12 digits, never starts with 0)."""
    return str(secrets.randbelow(9) + 1) + "".join(str(secrets.randbelow(10)) for _ in range(n - 1))


async def get_bank(session: AsyncSession, code: str) -> Bank:
    bank = await session.scalar(select(Bank).where(Bank.code == code.upper()))
    if bank is None:
        raise NotFound("Bank not found")
    return bank


async def system_account(session: AsyncSession, bank_id: uuid.UUID, code: str) -> Account:
    acct = await session.scalar(
        select(Account).where(Account.bank_id == bank_id, Account.system_code == code)
    )
    if acct is None:
        raise LookupError(f"system account {code} missing for bank {bank_id}")
    return acct


async def internal_account(session: AsyncSession, code: str) -> Account:
    bank = await get_bank(session, INTERNAL_BANK)
    return await system_account(session, bank.id, code)


async def create_system_accounts(session: AsyncSession, bank: Bank, codes: list[str]) -> None:
    for code in codes:
        session.add(
            Account(
                bank_id=bank.id,
                account_number=f"{bank.code}{code}"[:20],
                ifsc=f"{bank.ifsc_prefix}0000000",
                account_type=AccountType.system,
                label=f"{bank.short_name} {code.replace('_', ' ').title()}",
                system_code=code,
                allow_negative=True,
            )
        )
    await session.flush()


async def generate_account_number(session: AsyncSession, bank: Bank) -> str:
    base = {"AURB": "5010", "MERB": "6022", "KAVB": "7031", INTERNAL_BANK: "9900"}.get(
        bank.code, "8000"
    )
    while True:
        number = base + "".join(str(secrets.randbelow(10)) for _ in range(8))
        if not await session.scalar(select(Account.id).where(Account.account_number == number)):
            return number


async def open_account(
    session: AsyncSession,
    bank: Bank,
    customer: BankCustomer,
    account_type: AccountType = AccountType.savings,
    branch: str = "000101",
) -> Account:
    acct = Account(
        bank_id=bank.id,
        customer_id=customer.id,
        account_number=await generate_account_number(session, bank),
        ifsc=f"{bank.ifsc_prefix}0{branch}",
        account_type=account_type,
        label=f"{account_type.value.title()} account",
    )
    session.add(acct)
    await session.flush()
    return acct


async def find_account(session: AsyncSession, account_number: str, ifsc: str) -> Account | None:
    acct = await session.scalar(
        select(Account).where(
            Account.account_number == account_number,
            Account.ifsc == ifsc.upper(),
            Account.account_type.in_([AccountType.savings, AccountType.current]),
        )
    )
    return acct


async def deposit(
    session: AsyncSession,
    account: Account,
    amount_paise: int,
    note: str,
    at: datetime | None = None,
) -> Transaction:
    """Cash deposit at the branch: bank CASH -> customer account, recorded as a DEPOSIT txn."""
    cash = await system_account(session, account.bank_id, CASH)
    when = at or utcnow()
    txn = Transaction(
        utr=new_ref(),
        rrn=new_ref(),
        txn_type=TxnType.deposit,
        channel="branch",
        status=TxnStatus.success,
        amount_paise=amount_paise,
        note=note[:120],
        payee_account_id=account.id,
        payee_name=account.customer.full_name if account.customer else account.label,
        payee_bank_code=account.bank.code,
        payer_name=f"{account.bank.short_name} branch cash",
        payer_bank_code=account.bank.code,
        created_at=when,
        updated_at=when,
        completed_at=when,
    )
    session.add(txn)
    await session.flush()
    await post(
        session,
        [Leg(cash.id, -amount_paise), Leg(account.id, amount_paise)],
        kind="deposit",
        narration=f"Cash deposit {note}",
        txn_id=txn.id,
        at=when,
    )
    return txn


async def statement(
    session: AsyncSession,
    account_id: uuid.UUID,
    start: datetime | None = None,
    end: datetime | None = None,
    limit: int = 500,
) -> list[dict[str, Any]]:
    """Journal lines for an account joined with the switch transaction (UTR, counterparty)."""
    q = (
        select(JournalLine, JournalEntry, Transaction)
        .join(JournalEntry, JournalEntry.id == JournalLine.entry_id)
        .outerjoin(Transaction, Transaction.id == JournalEntry.txn_id)
        .where(JournalLine.account_id == account_id)
        .order_by(JournalLine.created_at.desc(), JournalLine.id.desc())
        .limit(limit)
    )
    if start:
        q = q.where(JournalLine.created_at >= start)
    if end:
        q = q.where(JournalLine.created_at < end)
    rows = (await session.execute(q)).unique().all()
    out: list[dict[str, Any]] = []
    for line, entry, txn in rows:
        credit = line.amount_paise > 0
        counterparty = None
        if txn is not None:
            counterparty = txn.payer_name if credit else txn.payee_name
        out.append(
            {
                "id": str(line.id),
                "date": line.created_at.isoformat(),
                "narration": entry.narration,
                "kind": entry.kind,
                "utr": txn.utr if txn else None,
                "mode": (txn.txn_type.value if txn else entry.kind.upper()),
                "channel": txn.channel if txn else None,
                "counterparty": counterparty,
                "txn_id": str(txn.id) if txn else None,
                "debit_paise": -line.amount_paise if not credit else 0,
                "credit_paise": line.amount_paise if credit else 0,
                "balance_paise": line.balance_after_paise,
            }
        )
    return out


async def customer_accounts(session: AsyncSession, customer_id: uuid.UUID) -> list[Account]:
    return list(
        (
            await session.execute(
                select(Account)
                .where(Account.customer_id == customer_id)
                .order_by(Account.created_at)
            )
        )
        .unique()
        .scalars()
        .all()
    )


async def recent_transactions_for_accounts(
    session: AsyncSession, account_ids: list[uuid.UUID], limit: int = 10
) -> list[Transaction]:
    if not account_ids:
        return []
    return list(
        (
            await session.execute(
                select(Transaction)
                .where(
                    or_(
                        Transaction.payer_account_id.in_(account_ids),
                        and_(
                            Transaction.payee_account_id.in_(account_ids),
                            Transaction.status.in_([TxnStatus.success, TxnStatus.credited]),
                        ),
                    )
                )
                .order_by(Transaction.created_at.desc())
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )


def beneficiary_active_after() -> datetime:
    return utcnow() + timedelta(minutes=get_settings().beneficiary_cooling_minutes)


def account_is_usable(acct: Account) -> bool:
    return acct.status == AccountStatus.active
