"""Bank staff console (/api/staff) and platform ops dashboard (/api/ops)."""

from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Query, Request
from sqlalchemy import Integer, case, cast, func, or_, select

from app import schemas as S
from app.audit import audit
from app.auth_service import issue_tokens
from app.bank import service as bank
from app.deps import AdminDep, SessionDep, StaffDep, client_ip
from app.errors import AppError, Conflict, Forbidden, NotFound, Unauthorized
from app.ledger.service import check_invariants
from app.models import (
    Account,
    AccountStatus,
    AuditLog,
    Bank,
    BankCustomer,
    Dispute,
    GatewayOrder,
    MerchantKey,
    Notification,
    PspUser,
    Role,
    StaffUser,
    Transaction,
    TxnStatus,
    TxnType,
    utcnow,
)
from app.security import TokenClaims, verify_secret
from app.switch import service as switch
from app.switch.service import Party, PaymentRequest

router = APIRouter(prefix="/api/staff", tags=["Bank staff console"])
ops = APIRouter(prefix="/api/ops", tags=["Platform ops"])


def _scope_bank(staff: StaffUser) -> uuid.UUID | None:
    """bank_staff only see their own bank; platform admins see everything."""
    return None if staff.role == Role.platform_admin else staff.bank_id


def _staff_json(s: StaffUser) -> dict[str, Any]:
    return {
        "id": str(s.id),
        "email": s.email,
        "full_name": s.full_name,
        "role": s.role.value,
        "bank_code": s.bank.code if s.bank else None,
        "bank_name": s.bank.name if s.bank else None,
    }


@router.post("/auth/login")
async def login(body: S.StaffLogin, session: SessionDep, request: Request) -> dict[str, Any]:
    staff = await session.scalar(select(StaffUser).where(StaffUser.email == body.email.lower()))
    if staff is None or not verify_secret(body.password, staff.password_hash):
        raise Unauthorized("Email or password is incorrect")
    audit(session, "staff", staff.id, "login", ip=client_ip(request))
    tokens = await issue_tokens(
        session,
        TokenClaims(staff.id, "staff", staff.role.value, staff.bank.code if staff.bank else None),
    )
    await session.commit()
    return {**tokens, "staff": _staff_json(staff)}


@router.get("/me")
async def me(staff: StaffDep) -> dict[str, Any]:
    return _staff_json(staff)


@router.get("/customers")
async def customers(
    session: SessionDep,
    staff: StaffDep,
    q: str | None = Query(default=None, max_length=80),
    bank_code: str | None = None,
) -> list[dict[str, Any]]:
    stmt = select(BankCustomer).order_by(BankCustomer.customer_ref).limit(100)
    scope = _scope_bank(staff)
    if scope:
        stmt = stmt.where(BankCustomer.bank_id == scope)
    elif bank_code:
        stmt = stmt.where(BankCustomer.bank_id == (await bank.get_bank(session, bank_code)).id)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(BankCustomer.full_name).like(like),
                func.lower(BankCustomer.customer_ref).like(like),
                BankCustomer.mobile.like(like),
            )
        )
    rows = (await session.execute(stmt)).unique().scalars().all()
    out = []
    for c in rows:
        accts = await bank.customer_accounts(session, c.id)
        out.append(
            {
                **S.customer_json(c),
                "accounts": len(accts),
                "total_balance_paise": sum(a.balance_paise for a in accts),
                "frozen": any(a.status == AccountStatus.frozen for a in accts),
            }
        )
    return out


@router.post("/customers", status_code=201, summary="Open a new customer + account + debit card")
async def open_customer(
    body: S.CustomerCreate, session: SessionDep, staff: StaffDep, request: Request
) -> dict[str, Any]:
    import secrets as _secrets

    from app.models import AccountType, DebitCard
    from app.security import hash_secret

    if staff.bank_id is not None:
        b = await session.get(Bank, staff.bank_id)
    else:
        b = await bank.get_bank(session, body.bank_code or "AURB")
    assert b is not None
    count = await session.scalar(select(func.count()).where(BankCustomer.bank_id == b.id))
    ref = f"{b.code}{200001 + int(count or 0)}"
    while await session.scalar(select(BankCustomer.id).where(BankCustomer.customer_ref == ref)):
        ref = f"{b.code}{_secrets.randbelow(900000) + 100000}"
    password = "Pw-" + _secrets.token_urlsafe(9)
    c = BankCustomer(
        bank_id=b.id,
        customer_ref=ref,
        full_name=body.full_name,
        mobile=body.mobile,
        email=body.email,
        password_hash=hash_secret(password),
    )
    session.add(c)
    await session.flush()
    await session.refresh(c)
    acct = await bank.open_account(session, b, c, AccountType(body.account_type))
    await session.refresh(acct)
    card = DebitCard(
        account_id=acct.id,
        last6=f"{_secrets.randbelow(10**6):06d}",
        expiry=f"{_secrets.randbelow(12) + 1:02d}/{utcnow().year % 100 + 4}",
    )
    session.add(card)
    if body.initial_deposit:
        await bank.deposit(session, acct, body.initial_deposit, "Initial deposit")
    audit(session, "staff", staff.id, "customer.opened", ref, ip=client_ip(request))
    await session.commit()
    return {
        "customer": S.customer_json(c),
        "temporary_password": password,
        "account": {**S.account_json(acct, full=True), "balance_paise": acct.balance_paise},
        "debit_card": {"last6": card.last6, "expiry": card.expiry},
    }


async def _scoped_customer(
    session: SessionDep, staff: StaffUser, customer_id: uuid.UUID
) -> BankCustomer:
    c = await session.get(BankCustomer, customer_id)
    scope = _scope_bank(staff)
    if c is None or (scope and c.bank_id != scope):
        raise NotFound("Customer not found")
    return c


async def _scoped_account(session: SessionDep, staff: StaffUser, account_id: uuid.UUID) -> Account:
    a = await session.get(Account, account_id)
    scope = _scope_bank(staff)
    if a is None or a.customer_id is None or (scope and a.bank_id != scope):
        raise NotFound("Account not found")
    return a


@router.get("/customers/{customer_id}")
async def customer(customer_id: uuid.UUID, session: SessionDep, staff: StaffDep) -> dict[str, Any]:
    c = await _scoped_customer(session, staff, customer_id)
    accts = await bank.customer_accounts(session, c.id)
    recent = await bank.recent_transactions_for_accounts(session, [a.id for a in accts], 20)
    return {
        "customer": {**S.customer_json(c), "mobile": c.mobile},
        "accounts": [
            {**S.account_json(a, full=True), "balance_paise": a.balance_paise} for a in accts
        ],
        "recent": [S.txn_json(t) for t in recent],
    }


@router.post("/accounts/{account_id}/{action}")
async def account_action(
    account_id: uuid.UUID, action: str, session: SessionDep, staff: StaffDep, request: Request
) -> dict[str, Any]:
    a = await _scoped_account(session, staff, account_id)
    if action not in {"freeze", "unfreeze"}:
        raise NotFound("Unknown action")
    a.status = AccountStatus.frozen if action == "freeze" else AccountStatus.active
    audit(session, "staff", staff.id, f"account.{action}", a.account_number, ip=client_ip(request))
    await session.commit()
    return {**S.account_json(a, full=True), "balance_paise": a.balance_paise}


@router.post(
    "/accounts/{account_id}/deposit",
    status_code=201,
    summary="Credit a cash deposit (funds demo accounts)",
)
async def deposit(
    account_id: uuid.UUID,
    body: S.DepositCreate,
    session: SessionDep,
    staff: StaffDep,
    request: Request,
) -> dict[str, Any]:
    a = await _scoped_account(session, staff, account_id)
    if body.amount > 10_00_000_00:
        raise AppError("Deposits are limited to Rs 10,00,000 at a time")
    txn = await bank.deposit(session, a, body.amount, body.note)
    audit(
        session,
        "staff",
        staff.id,
        "account.deposit",
        a.account_number,
        amount=body.amount,
        ip=client_ip(request),
    )
    await session.commit()
    return S.txn_json(txn)


@router.get("/transactions", summary="Switch transactions touching this bank")
async def transactions(
    session: SessionDep,
    staff: StaffDep,
    status: str | None = None,
    type: str | None = None,
    q: str | None = Query(default=None, max_length=40),
    limit: int = Query(default=50, ge=1, le=200),
) -> list[dict[str, Any]]:
    stmt = select(Transaction).order_by(Transaction.created_at.desc()).limit(limit)
    scope = _scope_bank(staff)
    if scope:
        code = (await session.get(Bank, scope)).code  # type: ignore[union-attr]
        stmt = stmt.where(
            or_(Transaction.payer_bank_code == code, Transaction.payee_bank_code == code)
        )
    if status:
        stmt = stmt.where(Transaction.status == TxnStatus(status.upper()))
    if type:
        stmt = stmt.where(Transaction.txn_type == TxnType(type.upper()))
    if q:
        stmt = stmt.where(
            or_(
                Transaction.utr == q,
                Transaction.payer_vpa == q.lower(),
                Transaction.payee_vpa == q.lower(),
            )
        )
    return [S.txn_json(t, events=True) for t in (await session.execute(stmt)).scalars().all()]


@router.get("/disputes")
async def disputes(
    session: SessionDep, staff: StaffDep, status: str | None = None
) -> list[dict[str, Any]]:
    stmt = (
        select(Dispute, Transaction)
        .join(Transaction, Transaction.id == Dispute.txn_id)
        .order_by(Dispute.created_at.desc())
    )
    scope = _scope_bank(staff)
    if scope:
        code = (await session.get(Bank, scope)).code  # type: ignore[union-attr]
        stmt = stmt.where(Transaction.payer_bank_code == code)
    if status:
        stmt = stmt.where(Dispute.status == status.upper())
    return [S.dispute_json(d, t) for d, t in (await session.execute(stmt)).all()]


@router.post("/disputes/{dispute_id}/resolve")
async def resolve_dispute(
    dispute_id: uuid.UUID,
    body: S.DisputeResolve,
    session: SessionDep,
    staff: StaffDep,
    request: Request,
) -> dict[str, Any]:
    d = await session.get(Dispute, dispute_id, with_for_update=True)
    txn = await session.get(Transaction, d.txn_id) if d else None
    if d is None or txn is None:
        raise NotFound("Dispute not found")
    scope = _scope_bank(staff)
    if scope and txn.payer_bank_code != (await session.get(Bank, scope)).code:  # type: ignore[union-attr]
        raise Forbidden("Only the payer's bank can resolve this dispute")
    if d.status != "OPEN":
        raise Conflict("Dispute is already resolved")
    if body.action == "refund":
        refund = await _refund_disputed(session, txn, d)
        d.refund_txn_id = refund.id
        d.status = "RESOLVED_REFUND"
        title = f"Dispute resolved: Rs {txn.amount_paise / 100:,.2f} refunded"
    else:
        d.status = "REJECTED"
        title = "Dispute closed without refund"
    d = await session.get(Dispute, dispute_id, populate_existing=True) or d
    d.status = "RESOLVED_REFUND" if body.action == "refund" else "REJECTED"
    d.resolution_note = body.note
    d.resolved_by = staff.id
    d.resolved_at = utcnow()
    session.add(
        Notification(
            user_id=d.user_id,
            kind="dispute",
            title=title,
            body=body.note or f"UTR {txn.utr}",
            link=f"/app/txn/{txn.id}",
        )
    )
    audit(
        session,
        "staff",
        staff.id,
        "dispute.resolved",
        str(d.id),
        resolution=body.action,
        ip=client_ip(request),
    )
    await session.commit()
    return S.dispute_json(d, txn)


async def _refund_disputed(session: SessionDep, txn: Transaction, d: Dispute) -> Transaction:
    """Chargeback from the payee account; if it lacks funds the payer's bank absorbs the
    refund from its CASH account (recovered offline)."""
    assert txn.payer_account_id and txn.payee_account_id
    payer = await session.get(Account, txn.payer_account_id)
    payee = await session.get(Account, txn.payee_account_id)
    assert payer is not None and payee is not None
    await session.commit()

    def req(source: Account, name: str, key: str) -> PaymentRequest:
        return PaymentRequest(
            payer=Party(
                source.id, name, source.bank.code, txn.payee_vpa if source.id == payee.id else None
            ),
            payee=Party(
                payer.id,
                txn.payer_name or "Customer",
                payer.bank.code,
                txn.payer_vpa,
                txn.payer_user_id,
            ),
            amount_paise=txn.amount_paise,
            txn_type=TxnType.refund,
            channel="dispute",
            note=f"Dispute refund for UTR {txn.utr}",
            category="refund",
            enforce_user_limits=False,
            idempotency_scope="dispute",
            idempotency_key=key,
        )

    refund = await switch.execute(req(payee, txn.payee_name or "Payee", f"{d.id}:chargeback"))
    if refund.status != TxnStatus.success:
        cash = await bank.system_account(session, payer.bank_id, bank.CASH)
        refund = await switch.execute(
            req(cash, f"{payer.bank.short_name} dispute desk", f"{d.id}:bank")
        )
    if refund.status != TxnStatus.success:  # pragma: no cover - cash accounts may go negative
        raise AppError("Refund could not be processed")
    return refund


@router.get("/audit")
async def audit_log(
    session: SessionDep, staff: StaffDep, limit: int = Query(default=100, le=500)
) -> list[dict[str, Any]]:
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)
    if staff.role != Role.platform_admin:
        stmt = stmt.where(AuditLog.actor_kind == "staff", AuditLog.actor_id == staff.id)
    return [
        {
            "id": str(a.id),
            "actor_kind": a.actor_kind,
            "actor_id": str(a.actor_id) if a.actor_id else None,
            "action": a.action,
            "target": a.target,
            "meta": a.meta,
            "ip": a.ip,
            "created_at": a.created_at.isoformat(),
        }
        for a in (await session.execute(stmt)).scalars().all()
    ]


# ---------------------------------------------------------------- platform ops


@ops.get("/metrics")
async def metrics(
    session: SessionDep, admin: AdminDep, days: int = Query(default=30, ge=1, le=90)
) -> dict[str, Any]:
    since = utcnow() - timedelta(days=days)
    base = [Transaction.created_at >= since, Transaction.txn_type.notin_([TxnType.deposit])]
    day = func.date_trunc("day", Transaction.created_at).label("d")
    is_ok = case((Transaction.status == TxnStatus.success, 1), else_=0)
    per_day = (
        await session.execute(
            select(
                day,
                func.count(),
                func.sum(is_ok),
                func.coalesce(
                    func.sum(
                        case(
                            (Transaction.status == TxnStatus.success, Transaction.amount_paise),
                            else_=0,
                        )
                    ),
                    0,
                ),
            )
            .where(*base)
            .group_by(day)
            .order_by(day)
        )
    ).all()
    total, ok, value = (
        await session.execute(
            select(
                func.count(),
                func.coalesce(func.sum(is_ok), 0),
                func.coalesce(
                    func.sum(
                        case(
                            (Transaction.status == TxnStatus.success, Transaction.amount_paise),
                            else_=0,
                        )
                    ),
                    0,
                ),
            ).where(*base)
        )
    ).one()
    reasons = (
        await session.execute(
            select(Transaction.failure_code, Transaction.failure_reason, func.count())
            .where(*base, Transaction.status.in_([TxnStatus.failed, TxnStatus.reversed]))
            .group_by(Transaction.failure_code, Transaction.failure_reason)
            .order_by(func.count().desc())
            .limit(8)
        )
    ).all()
    p95, p50 = (
        await session.execute(
            select(
                func.percentile_cont(0.95).within_group(Transaction.latency_ms),
                func.percentile_cont(0.5).within_group(Transaction.latency_ms),
            ).where(*base, Transaction.latency_ms.is_not(None))
        )
    ).one()
    top_banks = (
        await session.execute(
            select(
                Transaction.payer_bank_code,
                func.count(),
                func.sum(is_ok),
                func.coalesce(func.sum(Transaction.amount_paise), 0),
            )
            .where(*base, Transaction.payer_bank_code.is_not(None))
            .group_by(Transaction.payer_bank_code)
            .order_by(func.count().desc())
        )
    ).all()
    by_type = (
        await session.execute(
            select(Transaction.txn_type, func.count()).where(*base).group_by(Transaction.txn_type)
        )
    ).all()
    hourly = (
        await session.execute(
            select(
                cast(
                    func.extract("hour", func.timezone("Asia/Kolkata", Transaction.created_at)),
                    Integer,
                ).label("h"),
                func.count(),
            )
            .where(*base)
            .group_by("h")
            .order_by("h")
        )
    ).all()
    return {
        "days": days,
        "total": int(total),
        "success": int(ok),
        "value_paise": int(value),
        "success_rate": round(int(ok) / int(total) * 100, 2) if total else None,
        "p95_latency_ms": round(float(p95), 1) if p95 is not None else None,
        "p50_latency_ms": round(float(p50), 1) if p50 is not None else None,
        "per_day": [
            {
                "date": d.date().isoformat(),
                "count": int(c),
                "success": int(s or 0),
                "value_paise": int(v),
            }
            for d, c, s, v in per_day
        ],
        "failure_reasons": [{"code": c, "reason": r, "count": int(n)} for c, r, n in reasons],
        "top_banks": [
            {
                "bank": b,
                "count": int(c),
                "success_rate": round(int(s or 0) / int(c) * 100, 1),
                "value_paise": int(v),
            }
            for b, c, s, v in top_banks
        ],
        "by_type": {t.value: int(c) for t, c in by_type},
        "hourly": [{"hour": int(h), "count": int(c)} for h, c in hourly],
    }


@ops.get("/ledger")
async def ledger_health(session: SessionDep, admin: AdminDep) -> dict[str, Any]:
    inv = await check_invariants(session)
    positions = (
        await session.execute(
            select(Bank.code, Bank.name, Account.system_code, Account.balance_paise)
            .join(Bank, Bank.id == Account.bank_id)
            .where(Account.system_code.is_not(None))
            .order_by(Bank.code, Account.system_code)
        )
    ).all()
    customer_total = await session.scalar(
        select(func.coalesce(func.sum(Account.balance_paise), 0)).where(
            Account.system_code.is_(None)
        )
    )
    return {
        "invariants": inv,
        "healthy": inv["sum_of_all_lines"] == 0
        and not any(v for k, v in inv.items() if k != "sum_of_all_lines"),
        "customer_balances_paise": int(customer_total or 0),
        "system_accounts": [
            {"bank": c, "bank_name": n, "account": s, "balance_paise": int(b)}
            for c, n, s, b in positions
        ],
    }


@ops.post("/scheduler/run", summary="Run scheduled jobs now (collect expiry, AutoPay, webhooks)")
async def run_scheduler(admin: AdminDep) -> dict[str, int]:
    from app.scheduler import run_once

    return await run_once()


@ops.get("/merchants")
async def merchants(session: SessionDep, admin: AdminDep) -> list[dict[str, Any]]:
    rows = (
        (
            await session.execute(
                select(PspUser).where(PspUser.is_merchant.is_(True)).order_by(PspUser.full_name)
            )
        )
        .scalars()
        .all()
    )
    out = []
    for m in rows:
        keys = (
            (await session.execute(select(MerchantKey).where(MerchantKey.merchant_user_id == m.id)))
            .scalars()
            .all()
        )
        orders = await session.scalar(
            select(func.count()).where(GatewayOrder.merchant_user_id == m.id)
        )
        out.append(
            {
                "id": str(m.id),
                "name": m.full_name,
                "mobile": m.mobile,
                "category": m.merchant_category,
                "keys": [{"key_id": k.key_id, "status": k.status} for k in keys],
                "orders": int(orders or 0),
            }
        )
    return out


@ops.post("/merchants/{user_id}/keys", status_code=201, summary="Issue an API key for a merchant")
async def merchant_key(user_id: uuid.UUID, session: SessionDep, admin: AdminDep) -> dict[str, Any]:
    from app.gateway.service import create_key

    m = await session.get(PspUser, user_id)
    if m is None or not m.is_merchant:
        raise NotFound("Merchant not found")
    key, secret = await create_key(session, m)
    audit(session, "staff", admin.id, "gateway.key_created", key.key_id)
    await session.commit()
    return {"key_id": key.key_id, "key_secret": secret}


@ops.post("/topups/{order_id}/refund", summary="Refund a Razorpay wallet top-up")
async def refund_topup(
    order_id: str, session: SessionDep, admin: AdminDep, amount: int | None = None
) -> dict[str, Any]:
    from app.gateway.topup import refund_razorpay

    order = await session.scalar(
        select(GatewayOrder).where(
            or_(GatewayOrder.public_id == order_id, GatewayOrder.provider_order_id == order_id)
        )
    )
    if order is None or order.provider != "razorpay":
        raise NotFound("Razorpay order not found")
    out = await refund_razorpay(session, order, amount)
    audit(session, "staff", admin.id, "topup.refunded", order_id, amount=out["amount"])
    await session.commit()
    return out
