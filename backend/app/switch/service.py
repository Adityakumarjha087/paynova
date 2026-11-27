"""switch: the NPCI-like router.

A payment is a saga of short DB transactions so each state is durable:

  1. INITIATED  - txn row + idempotency key committed together (unique key => exactly once)
  2. DEBITED    - payer locked FOR UPDATE, limits/velocity checked, debit leg posted
  3. CREDITED   - payee bank credits the payee; SUCCESS follows immediately
     ...or the credit leg fails -> REVERSED (debit leg returned to the payer)
  FAILED        - any rejection before the debit leg (U30, limits, frozen account...)

Retrying a request with the same idempotency key returns the original transaction.
"""

from __future__ import annotations

import hashlib
import json
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.bank.service import new_ref
from app.config import get_settings
from app.db import get_sessionmaker
from app.errors import PaymentError
from app.events import get_broker
from app.logs import get_logger
from app.models import (
    Account,
    IdempotencyKey,
    Notification,
    PspUser,
    Transaction,
    TxnEvent,
    TxnStatus,
    TxnType,
    utcnow,
)
from app.notify.alerts import notify_transaction
from app.rails import get_rail

log = get_logger(__name__)
IST = ZoneInfo("Asia/Kolkata")
IN_FLIGHT = (TxnStatus.debited, TxnStatus.credited, TxnStatus.success)

CATEGORY_KEYWORDS: dict[str, tuple[str, ...]] = {
    "food": (
        "food",
        "lunch",
        "dinner",
        "breakfast",
        "cafe",
        "coffee",
        "chai",
        "pizza",
        "snack",
        "restaurant",
        "biryani",
        "tea",
    ),
    "groceries": ("grocery", "groceries", "vegetables", "milk", "kirana", "fruits", "mart"),
    "travel": (
        "cab",
        "taxi",
        "auto",
        "metro",
        "train",
        "bus",
        "flight",
        "fuel",
        "petrol",
        "travel",
    ),
    "bills": ("rent", "electricity", "bill", "recharge", "broadband", "wifi", "gas", "water"),
    "shopping": ("shopping", "clothes", "shoes", "store", "order", "gift"),
    "entertainment": ("movie", "concert", "game", "netflix", "music", "tickets", "subscription"),
    "health": ("medicine", "pharmacy", "doctor", "hospital", "gym"),
}


def categorise(note: str | None, merchant_category: str | None = None) -> str:
    if merchant_category:
        return merchant_category
    text = (note or "").lower()
    for cat, words in CATEGORY_KEYWORDS.items():
        if any(w in text for w in words):
            return cat
    return "transfer"


@dataclass
class Party:
    account_id: uuid.UUID
    name: str
    bank_code: str
    vpa: str | None = None
    user_id: uuid.UUID | None = None


@dataclass
class PaymentRequest:
    payer: Party
    payee: Party
    amount_paise: int
    txn_type: TxnType = TxnType.pay
    channel: str = "upi"
    note: str | None = None
    category: str | None = None
    initiator_user_id: uuid.UUID | None = None
    enforce_user_limits: bool = True
    idempotency_scope: str | None = None
    idempotency_key: str | None = None
    collect_id: uuid.UUID | None = None
    mandate_id: uuid.UUID | None = None
    risk_score: int = 0
    extra_hash: dict[str, Any] = field(default_factory=dict)

    def request_hash(self) -> str:
        body = {
            "payer": str(self.payer.account_id),
            "payee": str(self.payee.account_id),
            "amount": self.amount_paise,
            "note": self.note,
            "type": self.txn_type.value,
            **self.extra_hash,
        }
        return hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()


def start_of_day_ist(now: datetime | None = None) -> datetime:
    local = (now or utcnow()).astimezone(IST)
    return local.replace(hour=0, minute=0, second=0, microsecond=0)


def _event(txn: Transaction, status: TxnStatus, detail: str) -> TxnEvent:
    return TxnEvent(txn_id=txn.id, status=status.value, detail=detail, created_at=utcnow())


async def _load(session: AsyncSession, txn_id: uuid.UUID) -> Transaction:
    txn = await session.get(Transaction, txn_id, populate_existing=True)
    assert txn is not None
    return txn


async def _existing_for_key(
    session: AsyncSession, scope: str, key: str, request_hash: str
) -> Transaction | None:
    row = await session.get(IdempotencyKey, (scope, key))
    if row is None:
        return None
    if row.request_hash != request_hash:
        raise PaymentError("U66")
    assert row.txn_id is not None
    return await _load(session, row.txn_id)


async def initiate(req: PaymentRequest) -> tuple[Transaction, bool]:
    """Create the INITIATED transaction. Returns (txn, created). If the idempotency key was
    already used, returns the original transaction with created=False."""
    if req.amount_paise <= 0:
        raise PaymentError("Z8", "Amount must be greater than zero")
    sm = get_sessionmaker()
    req_hash = req.request_hash()
    async with sm() as session:
        if req.idempotency_key and req.idempotency_scope:
            existing = await _existing_for_key(
                session, req.idempotency_scope, req.idempotency_key, req_hash
            )
            if existing is not None:
                return existing, False
        txn = Transaction(
            utr=new_ref(),
            rrn=new_ref(),
            txn_type=req.txn_type,
            channel=req.channel,
            status=TxnStatus.initiated,
            amount_paise=req.amount_paise,
            note=req.note,
            category=req.category or categorise(req.note),
            initiator_user_id=req.initiator_user_id,
            payer_user_id=req.payer.user_id,
            payee_user_id=req.payee.user_id,
            payer_vpa=req.payer.vpa,
            payee_vpa=req.payee.vpa,
            payer_name=req.payer.name,
            payee_name=req.payee.name,
            payer_account_id=req.payer.account_id,
            payee_account_id=req.payee.account_id,
            payer_bank_code=req.payer.bank_code,
            payee_bank_code=req.payee.bank_code,
            risk_score=req.risk_score,
            collect_id=req.collect_id,
            mandate_id=req.mandate_id,
        )
        session.add(txn)
        await session.flush()
        session.add(_event(txn, TxnStatus.initiated, f"Request received via {req.channel.upper()}"))
        if req.idempotency_key and req.idempotency_scope:
            session.add(
                IdempotencyKey(
                    scope=req.idempotency_scope,
                    key=req.idempotency_key,
                    request_hash=req_hash,
                    txn_id=txn.id,
                )
            )
        try:
            await session.commit()
        except IntegrityError:
            # A concurrent request with the same key won the race: return its transaction.
            await session.rollback()
            assert req.idempotency_scope and req.idempotency_key
            existing = await _existing_for_key(
                session, req.idempotency_scope, req.idempotency_key, req_hash
            )
            if existing is None:  # pragma: no cover - defensive
                raise
            return existing, False
        return await _load(session, txn.id), True


async def _check_limits(session: AsyncSession, req: PaymentRequest, txn: Transaction) -> None:
    s = get_settings()
    payer_acct = await session.get(Account, req.payer.account_id)
    assert payer_acct is not None
    if req.channel == "upi" and not payer_acct.upi_enabled:
        raise PaymentError("XH")
    if req.amount_paise > s.per_txn_limit_paise:
        raise PaymentError("Z8")
    now = utcnow()
    day_start = start_of_day_ist(now)
    # Per-account daily limit (bank side), counted over all outgoing channels.
    acct_today = await session.scalar(
        select(func.coalesce(func.sum(Transaction.amount_paise), 0)).where(
            Transaction.payer_account_id == payer_acct.id,
            Transaction.status.in_(IN_FLIGHT),
            Transaction.created_at >= day_start,
            Transaction.id != txn.id,
        )
    )
    if int(acct_today or 0) + req.amount_paise > payer_acct.daily_limit_paise:
        raise PaymentError("Z7", "Daily limit set by the bank for this account has been reached")
    if not (req.enforce_user_limits and req.payer.user_id):
        return
    user = await session.get(PspUser, req.payer.user_id)
    assert user is not None
    base = select(Transaction).where(
        Transaction.payer_user_id == user.id,
        Transaction.status.in_(IN_FLIGHT),
        Transaction.channel == "upi",
        Transaction.id != txn.id,
    )
    today = base.where(Transaction.created_at >= day_start).subquery()
    total_today = int(
        await session.scalar(select(func.coalesce(func.sum(today.c.amount_paise), 0))) or 0
    )
    count_today = int(await session.scalar(select(func.count()).select_from(today)) or 0)
    if total_today + req.amount_paise > s.daily_limit_paise:
        raise PaymentError("Z7")
    if count_today + 1 > s.daily_txn_count_limit:
        raise PaymentError("Z7", "Daily number of UPI payments has been reached")
    if user.device_bound_at and now - user.device_bound_at < timedelta(
        hours=s.new_device_cooling_hours
    ):
        since_bind = base.where(Transaction.created_at >= user.device_bound_at).subquery()
        used = int(
            await session.scalar(select(func.coalesce(func.sum(since_bind.c.amount_paise), 0))) or 0
        )
        if used + req.amount_paise > s.new_device_limit_paise:
            raise PaymentError("ZX")
    recent = base.where(
        Transaction.created_at >= now - timedelta(seconds=s.velocity_window_seconds)
    ).subquery()
    if int(await session.scalar(select(func.count()).select_from(recent)) or 0) >= (
        s.velocity_max_txns
    ):
        raise PaymentError("ZA")


async def _fail(txn_id: uuid.UUID, status: TxnStatus, code: str, message: str) -> Transaction:
    async with get_sessionmaker()() as session:
        txn = await _load(session, txn_id)
        txn.status = status
        txn.failure_code = code
        txn.failure_reason = message[:200]
        txn.completed_at = utcnow()
        txn.latency_ms = int((txn.completed_at - txn.created_at).total_seconds() * 1000)
        session.add(_event(txn, status, f"{code}: {message}"[:255]))
        await session.commit()
        return await _load(session, txn_id)


async def process(req: PaymentRequest, txn: Transaction) -> Transaction:
    """Run the debit and credit legs for an INITIATED transaction."""
    rail = get_rail()
    sm = get_sessionmaker()
    started = time.perf_counter()

    # ---- debit leg
    try:
        async with sm() as session, session.begin():
            if req.enforce_user_limits and req.payer.user_id:
                # Serialise a user's payments so daily/velocity checks cannot race.
                await session.execute(
                    select(PspUser.id).where(PspUser.id == req.payer.user_id).with_for_update()
                )
            t = await _load(session, txn.id)
            if t.status != TxnStatus.initiated:
                raise PaymentError("UB")

            async def guard(t: Transaction = t, session: AsyncSession = session) -> None:
                await _check_limits(session, req, t)

            await rail.debit_leg(session, t, guard)
            t.status = TxnStatus.debited
            session.add(_event(t, TxnStatus.debited, f"Debited by {req.payer.bank_code} bank"))
    except PaymentError as e:
        if e.code == "UB":
            async with sm() as session:
                return await _load(session, txn.id)
        log.info("payment_failed", utr=txn.utr, code=e.code)
        return await _finish(await _fail(txn.id, TxnStatus.failed, e.code, e.message))

    # ---- credit leg (failure => reverse the debit leg)
    try:
        async with sm() as session, session.begin():
            t = await _load(session, txn.id)
            await rail.credit_leg(session, t)
            t.status = TxnStatus.credited
            session.add(_event(t, TxnStatus.credited, f"Credited by {req.payee.bank_code} bank"))
    except PaymentError as e:
        log.warning("credit_leg_failed_reversing", utr=txn.utr, code=e.code)
        async with sm() as session, session.begin():
            t = await _load(session, txn.id)
            await rail.reverse_debit(session, t)
            session.add(_event(t, TxnStatus.reversed, "Debit reversed to payer account"))
        return await _finish(await _fail(txn.id, TxnStatus.reversed, "U12", e.message))

    async with sm() as session, session.begin():
        t = await _load(session, txn.id)
        t.status = TxnStatus.success
        t.completed_at = utcnow()
        t.latency_ms = max(1, int((time.perf_counter() - started) * 1000))
        session.add(_event(t, TxnStatus.success, "Payment successful"))
    async with sm() as session:
        return await _finish(await _load(session, txn.id))


async def execute(req: PaymentRequest) -> Transaction:
    txn, created = await initiate(req)
    if not created:
        return txn
    return await process(req, txn)


async def _finish(txn: Transaction) -> Transaction:
    """Notify payer and payee (in-app + realtime + bank SMS)."""
    amount = f"Rs {txn.amount_paise / 100:,.2f}"
    notes: list[tuple[uuid.UUID, str, str, str]] = []
    if txn.payer_user_id:
        if txn.status == TxnStatus.success:
            notes.append(
                (
                    txn.payer_user_id,
                    "payment_sent",
                    f"Paid {amount}",
                    f"To {txn.payee_name} - UTR {txn.utr}",
                )
            )
        else:
            notes.append(
                (
                    txn.payer_user_id,
                    "payment_failed",
                    f"Payment of {amount} failed",
                    f"{txn.failure_code}: {txn.failure_reason}",
                )
            )
    if txn.payee_user_id and txn.status == TxnStatus.success:
        notes.append(
            (
                txn.payee_user_id,
                "payment_received",
                f"Received {amount}",
                f"From {txn.payer_name} - UTR {txn.utr}",
            )
        )
    if notes:
        async with get_sessionmaker()() as session:
            rows = [
                Notification(user_id=u, kind=k, title=t, body=b[:500], link=f"/app/txn/{txn.id}")
                for u, k, t, b in notes
            ]
            session.add_all(rows)
            await session.commit()
            broker = get_broker()
            for n in rows:
                await broker.publish(
                    n.user_id,
                    {
                        "type": "notification",
                        "id": str(n.id),
                        "kind": n.kind,
                        "title": n.title,
                        "body": n.body,
                        "link": n.link,
                        "txn_id": str(txn.id),
                        "status": txn.status.value,
                    },
                )
    # Bank SMS alerts (debit / credit / reversal / refund), after every commit above.
    await notify_transaction(txn)
    return txn
