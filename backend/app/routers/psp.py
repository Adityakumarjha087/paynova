"""PayNova app API (/api/psp)."""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Annotated, Any

import jwt
from fastapi import APIRouter, Header, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, or_, select, update

from app import schemas as S
from app.audit import audit
from app.auth_service import consume_otp, create_otp, issue_tokens, otp_response
from app.config import get_settings
from app.deps import PspUserDep, SessionDep, client_ip
from app.errors import AppError, NotFound, Unauthorized
from app.events import get_broker
from app.insights.service import ask
from app.models import (
    Account,
    Bank,
    BlockedPayee,
    CollectRequest,
    Dispute,
    Mandate,
    Notification,
    PspUser,
    Transaction,
    TxnStatus,
    Vpa,
)
from app.notify import alerts
from app.psp import service as psp
from app.rails.upi_intent import build_intent
from app.security import TokenClaims, create_stream_ticket, decode_token
from app.switch.service import start_of_day_ist

router = APIRouter(prefix="/api/psp", tags=["PayNova app"])


def _claims(user: PspUser) -> TokenClaims:
    return TokenClaims(user.id, "psp", user.role.value)


async def _me(session: SessionDep, user: PspUser) -> dict[str, Any]:
    vpas = await psp.user_vpas(session, user.id)
    linked = await psp.linked_accounts(session, user.id)
    wallet = await psp.ensure_wallet(session, user)
    return {
        "id": str(user.id),
        "mobile": user.mobile,
        "full_name": user.full_name,
        "is_merchant": user.is_merchant,
        "device_bound_at": user.device_bound_at.isoformat() if user.device_bound_at else None,
        "vpas": [S.vpa_json(v) for v in vpas],
        "linked_accounts": [S.linked_json(la) for la in linked],
        "wallet": {"id": str(wallet.id), "balance_paise": wallet.balance_paise},
        "onboarded": bool(user.full_name),
    }


# ---------------------------------------------------------------- auth


@router.post("/auth/otp", summary="Start sign-in / sign-up with a mobile OTP")
async def request_otp(body: S.OtpRequest, session: SessionDep) -> dict[str, object]:
    otp, code = await create_otp(session, "psp", body.mobile, "login")
    await session.commit()
    await alerts.notify_psp_login_otp(body.mobile, code)
    return otp_response(otp, code)


@router.post("/auth/verify", summary="Verify OTP, bind device, issue tokens")
async def verify_otp(body: S.OtpVerify, session: SessionDep, request: Request) -> dict[str, object]:
    await consume_otp(session, body.challenge_id, body.mobile, "login", body.otp)
    user, created = await psp.get_or_create_user(session, body.mobile, body.device_id)
    audit(session, "psp", user.id, "login", ip=client_ip(request))
    tokens = await issue_tokens(session, _claims(user))
    await session.commit()
    return {**tokens, "new_user": created or not user.full_name}


# ---------------------------------------------------------------- profile & UPI IDs


@router.get("/me")
async def me(session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    out = await _me(session, user)
    await session.commit()
    return out


@router.patch("/me", summary="Set name and (optionally) a custom UPI ID")
async def update_me(body: S.ProfileUpdate, session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    user.full_name = body.full_name
    if body.handle:
        vpa = await psp.create_vpa(session, user, body.handle)
        # The chosen UPI ID becomes primary (mobile-number lookups resolve to it).
        await session.execute(update(Vpa).where(Vpa.user_id == user.id).values(is_primary=False))
        vpa.is_primary = True
    await session.commit()
    return await _me(session, user)


@router.get("/vpas/available")
async def vpa_available(session: SessionDep, user: PspUserDep, handle: str) -> dict[str, Any]:
    ok, reason = await psp.handle_available(session, handle)
    return {"handle": psp.vpa_for(handle.lower()), "available": ok, "reason": reason}


@router.post("/vpas", status_code=201)
async def add_vpa(body: S.VpaCreate, session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    vpa = await psp.create_vpa(session, user, body.handle)
    await session.commit()
    return S.vpa_json(vpa)


async def _own_vpa(session: SessionDep, user: PspUser, vpa_id: uuid.UUID) -> Vpa:
    vpa = await session.get(Vpa, vpa_id)
    if vpa is None or vpa.user_id != user.id:
        raise NotFound("UPI ID not found")
    return vpa


@router.post("/vpas/{vpa_id}/primary")
async def primary_vpa(vpa_id: uuid.UUID, session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    vpa = await _own_vpa(session, user, vpa_id)
    await session.execute(update(Vpa).where(Vpa.user_id == user.id).values(is_primary=False))
    vpa.is_primary = True
    vpa.status = "active"
    await session.commit()
    return S.vpa_json(vpa)


@router.post("/vpas/{vpa_id}/status")
async def vpa_status(
    vpa_id: uuid.UUID, session: SessionDep, user: PspUserDep, active: bool = True
) -> dict[str, Any]:
    vpa = await _own_vpa(session, user, vpa_id)
    if not active and vpa.is_primary:
        raise AppError("Make another UPI ID primary before disabling this one")
    vpa.status = "active" if active else "disabled"
    audit(session, "psp", user.id, "vpa.status", vpa.handle, active=active)
    await session.commit()
    return S.vpa_json(vpa)


@router.delete("/vpas/{vpa_id}", status_code=204)
async def delete_vpa(vpa_id: uuid.UUID, session: SessionDep, user: PspUserDep) -> None:
    vpa = await _own_vpa(session, user, vpa_id)
    if vpa.is_mobile or vpa.is_primary:
        raise AppError("The mobile-number or primary UPI ID cannot be deleted")
    await session.delete(vpa)
    audit(session, "psp", user.id, "vpa.deleted", vpa.handle)
    await session.commit()


# ---------------------------------------------------------------- banks & linking


@router.get("/banks")
async def banks(session: SessionDep, user: PspUserDep) -> list[dict[str, Any]]:
    rows = (
        await session.execute(select(Bank).where(Bank.is_internal.is_(False)).order_by(Bank.name))
    ).scalars()
    return [
        {"code": b.code, "name": b.name, "short_name": b.short_name, "theme": b.theme} for b in rows
    ]


@router.get("/banks/{bank_code}/discover", summary="Find accounts at a bank for your mobile")
async def discover(bank_code: str, session: SessionDep, user: PspUserDep) -> list[dict[str, Any]]:
    accounts = await psp.discover_accounts(session, user, bank_code)
    linked = {la.account_id for la in await psp.linked_accounts(session, user.id)}
    return [{**S.account_json(a), "linked": a.id in linked} for a in accounts]


@router.get("/linked-accounts")
async def list_linked(session: SessionDep, user: PspUserDep) -> list[dict[str, Any]]:
    return [S.linked_json(la) for la in await psp.linked_accounts(session, user.id)]


@router.post("/linked-accounts", status_code=201)
async def link(body: S.LinkRequest, session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    la = await psp.link_account(session, user, body.account_id)
    await session.commit()
    return S.linked_json(la)


@router.post("/linked-accounts/{linked_id}/primary")
async def make_primary(
    linked_id: uuid.UUID, session: SessionDep, user: PspUserDep
) -> dict[str, Any]:
    await psp.set_primary(session, user, linked_id)
    await session.commit()
    return S.linked_json(await psp.get_linked(session, user, linked_id))


@router.delete("/linked-accounts/{linked_id}", status_code=204)
async def remove_linked(linked_id: uuid.UUID, session: SessionDep, user: PspUserDep) -> None:
    await psp.unlink(session, user, linked_id)
    await session.commit()


@router.post(
    "/linked-accounts/{linked_id}/pin/otp", summary="OTP for setting/resetting the UPI PIN"
)
async def pin_otp(linked_id: uuid.UUID, session: SessionDep, user: PspUserDep) -> dict[str, object]:
    la = await psp.get_linked(session, user, linked_id)
    otp, code = await create_otp(session, "pin", user.mobile, f"pin:{linked_id}")
    await session.commit()
    await alerts.notify_pin_otp(user.mobile, la.account_id, code)
    return otp_response(otp, code)


@router.post("/linked-accounts/{linked_id}/pin", summary="Set or reset UPI PIN (card + OTP)")
async def set_pin(
    linked_id: uuid.UUID, body: S.PinSet, session: SessionDep, user: PspUserDep
) -> dict[str, Any]:
    la = await psp.get_linked(session, user, linked_id)
    await consume_otp(session, body.challenge_id, user.mobile, f"pin:{linked_id}", body.otp)
    await psp.set_pin(session, user, la, body.card_last6, body.expiry, body.pin)
    await session.commit()
    return S.linked_json(la)


@router.post("/linked-accounts/{linked_id}/pin/change")
async def change_pin(
    linked_id: uuid.UUID, body: S.PinChange, session: SessionDep, user: PspUserDep
) -> dict[str, Any]:
    la = await psp.get_linked(session, user, linked_id)
    await psp.change_pin(session, user, la, body.old_pin, body.new_pin)
    await session.commit()
    return S.linked_json(la)


@router.post("/linked-accounts/{linked_id}/balance", summary="Check balance (requires UPI PIN)")
async def balance(
    linked_id: uuid.UUID, body: S.PinOnly, session: SessionDep, user: PspUserDep
) -> dict[str, Any]:
    la = await psp.get_linked(session, user, linked_id)
    await psp.verify_pin(session, la, body.pin)
    acct = await session.get(Account, la.account_id, populate_existing=True)
    assert acct is not None
    audit(session, "psp", user.id, "balance.checked", str(la.id))
    await session.commit()
    return {
        "linked_account_id": str(la.id),
        "balance_paise": acct.balance_paise,
        "as_of": datetime.now().astimezone().isoformat(),
    }


# ---------------------------------------------------------------- resolve & pay


async def _resolve(session: SessionDep, ref: S.PayeeRef) -> psp.ResolvedPayee:
    if ref.type == "vpa" and ref.vpa:
        return await psp.resolve_vpa(session, ref.vpa)
    if ref.type == "mobile" and ref.mobile:
        return await psp.resolve_mobile(session, ref.mobile)
    if ref.type == "account" and ref.account_number and ref.ifsc:
        return await psp.resolve_account(session, ref.account_number, ref.ifsc)
    raise AppError("Payee details are incomplete")


@router.post("/resolve", summary="Verify payee name before paying (+ risk hints)")
async def resolve(
    body: S.PayeeRef, session: SessionDep, user: PspUserDep, amount: str | None = None
) -> dict[str, Any]:
    payee = await _resolve(session, body)
    amount_paise = 100
    if amount:
        try:
            amount_paise = S.parse_amount_to_paise(amount)
        except ValueError:
            amount_paise = 100
    risk = await psp.assess_risk(session, user, payee, amount_paise)
    return {
        "name": payee.name,
        "vpa": payee.vpa,
        "bank_code": payee.bank_code,
        "masked_account": payee.masked_account,
        "is_merchant": payee.is_merchant,
        "is_self": payee.user_id == user.id,
        "blocked": await psp.is_blocked(session, user.id, payee.vpa),
        "risk": {"score": risk.score, "level": risk.level, "reasons": risk.reasons},
    }


@router.post("/payments", status_code=201, summary="Pay a UPI ID, mobile, account+IFSC or QR order")
async def pay(
    body: S.PayRequest,
    session: SessionDep,
    user: PspUserDep,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key", max_length=80)] = None,
) -> dict[str, Any]:
    if body.order_ref:
        from app.gateway.service import pay_order_from_app

        if body.linked_account_id is None or body.pin is None:
            raise AppError("Choose a bank account and enter your UPI PIN")
        _, txn = await pay_order_from_app(
            session, user, body.order_ref, body.linked_account_id, body.pin
        )
        if txn is None:  # pragma: no cover - defensive
            raise AppError("Payment could not be started")
        return S.txn_json(txn, user.id, events=True)
    payee = await _resolve(session, body.payee)
    if body.source == "wallet":
        txn = await psp.pay_from_wallet(
            session,
            user,
            payee=payee,
            amount_paise=body.amount,
            note=body.note,
            idempotency_key=idempotency_key,
        )
    else:
        linked_id = body.linked_account_id
        if linked_id is None:
            primary = await psp.primary_linked(session, user.id)
            if primary is None:
                raise AppError("Link a bank account first")
            linked_id = primary.id
        txn = await psp.pay(
            session,
            user,
            linked_id=linked_id,
            pin=body.pin,
            payee=payee,
            amount_paise=body.amount,
            note=body.note,
            idempotency_key=idempotency_key,
        )
    return S.txn_json(txn, user.id, events=True)


# ---------------------------------------------------------------- history


@router.get("/transactions")
async def transactions(
    session: SessionDep,
    user: PspUserDep,
    q: str | None = Query(default=None, max_length=80),
    status: str | None = None,
    direction: str | None = Query(default=None, pattern="^(debit|credit)$"),
    category: str | None = None,
    start: datetime | None = None,
    end: datetime | None = None,
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    conds: list[Any] = [psp.user_txn_filter(user.id)]
    if direction == "debit":
        conds.append(Transaction.payer_user_id == user.id)
    elif direction == "credit":
        conds.append(Transaction.payee_user_id == user.id)
    if status:
        conds.append(Transaction.status == TxnStatus(status.upper()))
    if category:
        conds.append(Transaction.category == category)
    if start:
        conds.append(Transaction.created_at >= start)
    if end:
        conds.append(Transaction.created_at < end)
    if q:
        like = f"%{q.lower()}%"
        conds.append(
            or_(
                func.lower(Transaction.payee_name).like(like),
                func.lower(Transaction.payer_name).like(like),
                func.lower(func.coalesce(Transaction.note, "")).like(like),
                func.lower(func.coalesce(Transaction.payee_vpa, "")).like(like),
                func.lower(func.coalesce(Transaction.payer_vpa, "")).like(like),
                Transaction.utr == q,
            )
        )
    total = await session.scalar(select(func.count()).select_from(Transaction).where(*conds))
    rows = (
        (
            await session.execute(
                select(Transaction)
                .where(*conds)
                .order_by(Transaction.created_at.desc())
                .limit(limit)
                .offset(offset)
            )
        )
        .scalars()
        .all()
    )
    return {"total": int(total or 0), "items": [S.txn_json(t, user.id) for t in rows]}


@router.get("/transactions/{txn_id}")
async def transaction(txn_id: uuid.UUID, session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    txn = await psp.transaction_for_user(session, user, txn_id)
    body = S.txn_json(txn, user.id, events=True)
    d = await session.scalar(select(Dispute).where(Dispute.txn_id == txn.id))
    body["dispute"] = S.dispute_json(d) if d else None
    return body


@router.post("/transactions/{txn_id}/dispute", status_code=201)
async def dispute(
    txn_id: uuid.UUID, body: S.DisputeCreate, session: SessionDep, user: PspUserDep
) -> dict[str, Any]:
    d = await psp.raise_dispute(session, user, txn_id, body.reason, body.description)
    await session.commit()
    return S.dispute_json(d)


@router.get("/disputes")
async def disputes(session: SessionDep, user: PspUserDep) -> list[dict[str, Any]]:
    rows = (
        await session.execute(
            select(Dispute, Transaction)
            .join(Transaction, Transaction.id == Dispute.txn_id)
            .where(Dispute.user_id == user.id)
            .order_by(Dispute.created_at.desc())
        )
    ).all()
    return [S.dispute_json(d, t) for d, t in rows]


@router.get("/dispute-reasons")
async def dispute_reasons() -> dict[str, str]:
    return psp.DISPUTE_REASONS


@router.get("/contacts", summary="Recent payees")
async def contacts(session: SessionDep, user: PspUserDep) -> list[dict[str, Any]]:
    rows = (
        await session.execute(
            select(
                Transaction.payee_vpa,
                Transaction.payee_name,
                func.max(Transaction.created_at),
                func.count(),
            )
            .where(
                Transaction.payer_user_id == user.id,
                Transaction.payee_vpa.is_not(None),
                Transaction.status == TxnStatus.success,
            )
            .group_by(Transaction.payee_vpa, Transaction.payee_name)
            .order_by(func.max(Transaction.created_at).desc())
            .limit(20)
        )
    ).all()
    blocked = set(
        (
            await session.execute(select(BlockedPayee.vpa).where(BlockedPayee.user_id == user.id))
        ).scalars()
    )
    return [
        {
            "vpa": v,
            "name": n,
            "last_paid_at": at.isoformat(),
            "count": int(c),
            "blocked": v in blocked,
        }
        for v, n, at, c in rows
    ]


@router.get("/limits")
async def limits(session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    s = get_settings()
    day = start_of_day_ist()
    used, count = (
        await session.execute(
            select(func.coalesce(func.sum(Transaction.amount_paise), 0), func.count()).where(
                Transaction.payer_user_id == user.id,
                Transaction.channel == "upi",
                Transaction.status.in_([TxnStatus.debited, TxnStatus.credited, TxnStatus.success]),
                Transaction.created_at >= day,
            )
        )
    ).one()
    cooling_until = None
    if user.device_bound_at:
        from datetime import timedelta

        until = user.device_bound_at + timedelta(hours=s.new_device_cooling_hours)
        cooling_until = until.isoformat() if until > datetime.now(until.tzinfo) else None
    return {
        "per_txn_limit_paise": s.per_txn_limit_paise,
        "daily_limit_paise": s.daily_limit_paise,
        "daily_used_paise": int(used),
        "daily_txn_count_limit": s.daily_txn_count_limit,
        "daily_txn_count": int(count),
        "new_device_limit_paise": s.new_device_limit_paise,
        "new_device_cooling_until": cooling_until,
        "wallet_txn_limit_paise": s.wallet_txn_limit_paise,
        "wallet_max_balance_paise": s.wallet_max_balance_paise,
    }


# ---------------------------------------------------------------- collect & split


@router.post("/collect", status_code=201, summary="Request money from a UPI ID")
async def collect(body: S.CollectCreate, session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    cr = await psp.create_collect(
        session, user, body.payer_vpa, body.amount, body.note, expiry_minutes=body.expiry_minutes
    )
    await session.commit()
    await get_broker().publish(cr.payer_user_id, {"type": "collect_request", "id": str(cr.id)})
    await alerts.notify_collects([cr.id])
    return S.collect_json(cr)


@router.get("/collect")
async def list_collect(session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    await psp.expire_collects(session)
    incoming = (
        (
            await session.execute(
                select(CollectRequest)
                .where(CollectRequest.payer_user_id == user.id)
                .order_by(CollectRequest.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    outgoing = (
        (
            await session.execute(
                select(CollectRequest)
                .where(CollectRequest.requester_user_id == user.id)
                .order_by(CollectRequest.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    return {
        "incoming": [S.collect_json(c) for c in incoming],
        "outgoing": [S.collect_json(c) for c in outgoing],
    }


@router.post("/collect/{collect_id}/approve")
async def approve(
    collect_id: uuid.UUID, body: S.CollectApprove, session: SessionDep, user: PspUserDep
) -> dict[str, Any]:
    txn = await psp.approve_collect(session, user, collect_id, body.linked_account_id, body.pin)
    return S.txn_json(txn, user.id, events=True)


@router.post("/collect/{collect_id}/decline")
async def decline(collect_id: uuid.UUID, session: SessionDep, user: PspUserDep) -> dict[str, str]:
    await psp.decline_collect(session, user, collect_id)
    return {"status": "DECLINED"}


@router.post("/split", status_code=201, summary="Split a bill: one collect request per person")
async def split(body: S.SplitCreate, session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    vpas = list(dict.fromkeys(body.vpas))
    people = len(vpas) + (1 if body.include_me else 0)
    share = body.total // people
    if share < 100:
        raise AppError("Each share must be at least Rs 1")
    group = uuid.uuid4()
    created = []
    for i, vpa in enumerate(vpas):
        # The first person absorbs rounding so shares always add up to the total.
        amount = share + (body.total - share * people if i == 0 else 0)
        created.append(
            await psp.create_collect(session, user, vpa, amount, body.note, split_group=group)
        )
    await session.commit()
    await alerts.notify_collects([c.id for c in created])
    return {
        "split_group": str(group),
        "share_paise": share,
        "requests": [S.collect_json(c) for c in created],
    }


# ---------------------------------------------------------------- mandates


@router.get("/mandates")
async def mandates(session: SessionDep, user: PspUserDep) -> list[dict[str, Any]]:
    rows = (
        (
            await session.execute(
                select(Mandate)
                .where(Mandate.user_id == user.id)
                .order_by(Mandate.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [S.mandate_json(m) for m in rows]


@router.post("/mandates", status_code=201, summary="Create an AutoPay mandate (PIN once)")
async def create_mandate(
    body: S.MandateCreate, session: SessionDep, user: PspUserDep
) -> dict[str, Any]:
    m = await psp.create_mandate(
        session,
        user,
        body.linked_account_id,
        body.pin,
        body.payee_vpa,
        body.amount,
        body.frequency,
        body.note,
        body.start_in_minutes,
    )
    await session.commit()
    return S.mandate_json(m)


@router.post("/mandates/{mandate_id}/{action}")
async def mandate_action(
    mandate_id: uuid.UUID, action: str, session: SessionDep, user: PspUserDep
) -> dict[str, Any]:
    m = await session.get(Mandate, mandate_id)
    if m is None or m.user_id != user.id:
        raise NotFound("Mandate not found")
    transitions = {
        "pause": ("ACTIVE", "PAUSED"),
        "resume": ("PAUSED", "ACTIVE"),
        "revoke": (None, "REVOKED"),
    }
    if action not in transitions:
        raise NotFound("Unknown action")
    need, to = transitions[action]
    if m.status == "REVOKED" or (need and m.status != need):
        raise AppError(f"Cannot {action} a {m.status.lower()} mandate")
    m.status = to
    audit(session, "psp", user.id, f"mandate.{action}", str(m.id))
    await session.commit()
    return S.mandate_json(m)


# ---------------------------------------------------------------- QR, blocking, insights


@router.get("/qr", summary="UPI intent for My QR (optionally with a fixed amount)")
async def my_qr(
    session: SessionDep, user: PspUserDep, amount: str | None = None, note: str | None = None
) -> dict[str, Any]:
    vpa = await psp.primary_vpa(session, user.id)
    amount_paise = S.parse_amount_to_paise(amount) if amount else None
    return {
        "vpa": vpa.handle,
        "name": user.full_name,
        "intent": build_intent(vpa.handle, user.full_name or vpa.handle, amount_paise, note),
    }


@router.get("/blocked")
async def blocked(session: SessionDep, user: PspUserDep) -> list[str]:
    return list(
        (
            await session.execute(select(BlockedPayee.vpa).where(BlockedPayee.user_id == user.id))
        ).scalars()
    )


@router.post("/blocked", status_code=201)
async def block(body: S.BlockCreate, session: SessionDep, user: PspUserDep) -> dict[str, str]:
    if not await psp.is_blocked(session, user.id, body.vpa):
        session.add(BlockedPayee(user_id=user.id, vpa=body.vpa))
        audit(session, "psp", user.id, "payee.blocked", body.vpa)
        await session.commit()
    return {"vpa": body.vpa}


@router.delete("/blocked/{vpa}", status_code=204)
async def unblock(vpa: str, session: SessionDep, user: PspUserDep) -> None:
    row = await session.scalar(
        select(BlockedPayee).where(BlockedPayee.user_id == user.id, BlockedPayee.vpa == vpa.lower())
    )
    if row:
        await session.delete(row)
        await session.commit()


@router.post("/insights", summary="Ask about your own spending in plain language")
async def insights(
    body: S.InsightQuestion, session: SessionDep, user: PspUserDep
) -> dict[str, Any]:
    return await ask(session, user.id, body.question)


@router.get("/insights/summary")
async def insights_summary(session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    return await ask(session, user.id, "How much did I spend in the last 30 days?")


# ---------------------------------------------------------------- notifications (+ SSE)


@router.get("/notifications")
async def notifications(session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    rows = (
        (
            await session.execute(
                select(Notification)
                .where(Notification.user_id == user.id)
                .order_by(Notification.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    unread = await session.scalar(
        select(func.count()).where(Notification.user_id == user.id, Notification.read.is_(False))
    )
    return {"unread": int(unread or 0), "items": [S.notification_json(n) for n in rows]}


@router.post("/notifications/read")
async def mark_read(session: SessionDep, user: PspUserDep) -> dict[str, str]:
    await session.execute(
        update(Notification).where(Notification.user_id == user.id).values(read=True)
    )
    await session.commit()
    return {"status": "ok"}


@router.post("/notifications/ticket", summary="Short-lived ticket for the SSE stream")
async def stream_ticket(user: PspUserDep) -> dict[str, str]:
    return {"ticket": create_stream_ticket(user.id)}


@router.get("/notifications/stream", summary="Server-sent events (realtime notifications)")
async def stream(ticket: str, request: Request) -> StreamingResponse:
    try:
        payload = decode_token(ticket, "stream")
    except (jwt.PyJWTError, ValueError) as e:
        raise Unauthorized("Invalid stream ticket") from e
    user_id = str(payload["sub"])

    async def gen() -> AsyncIterator[str]:
        async with get_broker().subscribe(user_id) as q:
            yield "event: ready\ndata: {}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(q.get(), timeout=15)
                    yield f"event: {event.get('type', 'message')}\ndata: {json.dumps(event)}\n\n"
                except TimeoutError:
                    yield ": keep-alive\n\n"

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ---------------------------------------------------------------- PayNova Balance (wallet)


@router.get("/wallet")
async def wallet(session: SessionDep, user: PspUserDep) -> dict[str, Any]:
    w = await psp.ensure_wallet(session, user)
    await session.commit()
    s = get_settings()
    return {
        "id": str(w.id),
        "balance_paise": w.balance_paise,
        "max_balance_paise": s.wallet_max_balance_paise,
        "txn_limit_paise": s.wallet_txn_limit_paise,
        "gateway_provider": s.gateway_provider,
        "razorpay_key_id": s.razorpay_key_id if s.razorpay_enabled else None,
    }


@router.post("/wallet/topup", status_code=201, summary="Add money: creates a gateway order")
async def topup(
    body: S.TopupCreate,
    session: SessionDep,
    user: PspUserDep,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key", max_length=80)] = None,
) -> dict[str, Any]:
    from app.gateway.topup import create_topup

    return await create_topup(session, user, body.amount, idempotency_key)


@router.post("/wallet/topup/verify", summary="Verify the gateway signature for a top-up")
async def topup_verify(
    body: S.TopupVerify, session: SessionDep, user: PspUserDep
) -> dict[str, Any]:
    from app.gateway.topup import verify_topup

    return await verify_topup(session, user, body.order_id, body.payment_id, body.signature)
