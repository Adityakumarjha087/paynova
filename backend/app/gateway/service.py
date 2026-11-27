"""PayNova Checkout sandbox: a Razorpay-style payment gateway running on the simulated rails.

Objects: merchant keys, orders (order_*), payments (pay_*), refunds (rfnd_*), webhook
endpoints and deliveries. Real money movement inside the simulation: UPI and netbanking
payments debit the payer's simulated bank account through the switch; card and sandbox test
values debit clearing accounts. Every capture/refund is an idempotent switch transaction.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import secrets
import string
import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import httpx
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.bank.service import CARD_CLEARING, SANDBOX_PAYER, internal_account
from app.config import get_settings
from app.db import get_sessionmaker
from app.errors import AppError, Conflict, NotFound, PaymentError, Unauthorized
from app.logs import get_logger
from app.models import (
    Account,
    BankCustomer,
    CollectRequest,
    GatewayOrder,
    GatewayPayment,
    GatewayRefund,
    MerchantKey,
    PspUser,
    Transaction,
    TxnStatus,
    TxnType,
    WebhookDelivery,
    WebhookEndpoint,
    utcnow,
)
from app.notify import alerts
from app.rails.upi_intent import build_intent
from app.security import constant_time_eq, hash_secret, hmac_sha256_hex, verify_secret
from app.switch import service as switch
from app.switch.service import Party, PaymentRequest

log = get_logger(__name__)
_ALPHABET = string.ascii_letters + string.digits

SANDBOX_VPAS = {
    "success@paynova": "success",
    "failure@paynova": "failure",
    "timeout@paynova": "timeout",
}
TEST_CARDS = {
    "4111111111111111": "success",
    "5555555555554444": "success",
    "4000000000000002": "failure",
    "4000000000000119": "timeout",
}
WEBHOOK_EVENTS = ["payment.captured", "payment.failed", "order.paid", "refund.processed"]


def public_id(prefix: str) -> str:
    return prefix + "_" + "".join(secrets.choice(_ALPHABET) for _ in range(14))


# ---------------------------------------------------------------- keys


def derive_secret(key_id: str) -> str:
    """Key secrets are derived, never stored: HMAC(master secret, key_id)."""
    digest = hmac_sha256_hex(get_settings().gateway_master_secret, key_id)
    return f"pnsk_{key_id.split('_')[1]}_{digest[:32]}"


async def create_key(
    session: AsyncSession, merchant: PspUser, mode: str = "test"
) -> tuple[MerchantKey, str]:
    key = MerchantKey(
        merchant_user_id=merchant.id, key_id=f"pn_{mode}_" + public_id("k")[2:], mode=mode
    )
    session.add(key)
    await session.flush()
    return key, derive_secret(key.key_id)


async def authenticate_key(
    session: AsyncSession, key_id: str, secret: str
) -> tuple[PspUser, MerchantKey]:
    key = await session.scalar(select(MerchantKey).where(MerchantKey.key_id == key_id))
    if key is None or key.status != "active" or not constant_time_eq(derive_secret(key_id), secret):
        raise Unauthorized("Invalid API key or secret")
    merchant = await session.get(PspUser, key.merchant_user_id)
    assert merchant is not None
    return merchant, key


def payment_signature(key_id: str, order_public_id: str, payment_public_id: str) -> str:
    return hmac_sha256_hex(derive_secret(key_id), f"{order_public_id}|{payment_public_id}")


def verify_payment_signature(
    key_id: str, secret: str, order_id: str, payment_id: str, signature: str
) -> bool:
    """What a merchant server does: HMAC_SHA256(secret, order_id|payment_id) == signature."""
    return constant_time_eq(hmac_sha256_hex(secret, f"{order_id}|{payment_id}"), signature)


# ---------------------------------------------------------------- serializers


def order_json(o: GatewayOrder) -> dict[str, Any]:
    return {
        "id": o.public_id,
        "entity": "order",
        "amount": o.amount_paise,
        "amount_paid": o.amount_paid_paise,
        "amount_due": max(0, o.amount_paise - o.amount_paid_paise),
        "currency": o.currency,
        "receipt": o.receipt,
        "status": o.status,
        "attempts": o.attempts,
        "notes": o.notes,
        "purpose": o.purpose,
        "created_at": int(o.created_at.timestamp()),
    }


def payment_json(p: GatewayPayment, order: GatewayOrder | None = None) -> dict[str, Any]:
    status = p.status
    if p.status == "captured" and p.refunded_paise:
        status = "refunded" if p.refunded_paise == p.amount_paise else "partially_refunded"
    body: dict[str, Any] = {
        "id": p.public_id,
        "entity": "payment",
        "amount": p.amount_paise,
        "currency": "INR",
        "status": status,
        "method": p.method,
        "flow": p.flow,
        "amount_refunded": p.refunded_paise,
        "vpa": p.vpa,
        "card_last4": p.card_last4,
        "bank": p.bank_code,
        "error_code": p.error_code,
        "error_description": p.error_description,
        "created_at": int(p.created_at.timestamp()),
        "captured_at": int(p.captured_at.timestamp()) if p.captured_at else None,
    }
    if order is not None:
        body["order_id"] = order.public_id
    return body


def refund_json(r: GatewayRefund, payment: GatewayPayment) -> dict[str, Any]:
    return {
        "id": r.public_id,
        "entity": "refund",
        "payment_id": payment.public_id,
        "amount": r.amount_paise,
        "currency": "INR",
        "status": r.status,
        "notes": r.notes,
        "created_at": int(r.created_at.timestamp()),
    }


# ---------------------------------------------------------------- orders


async def merchant_credit_account(session: AsyncSession, merchant: PspUser) -> uuid.UUID:
    from app.psp.service import primary_linked

    la = await primary_linked(session, merchant.id)
    if la is None:
        raise AppError("Merchant has no settlement bank account linked")
    return la.account_id


async def create_order(
    session: AsyncSession,
    merchant: PspUser,
    *,
    amount_paise: int,
    currency: str = "INR",
    receipt: str | None = None,
    notes: dict[str, Any] | None = None,
    idempotency_key: str | None = None,
    key_id: str | None = None,
    purpose: str = "merchant",
    credit_account_id: uuid.UUID | None = None,
    user_id: uuid.UUID | None = None,
) -> tuple[GatewayOrder, bool]:
    """Create an order; repeating the same Idempotency-Key returns the original order."""
    if currency != "INR":
        raise AppError("Only INR is supported")
    if amount_paise < 100:
        raise AppError("Minimum order amount is 100 paise (Rs 1)")
    if amount_paise > get_settings().per_txn_limit_paise:
        raise PaymentError("Z8")
    if idempotency_key:
        existing = await session.scalar(
            select(GatewayOrder).where(
                GatewayOrder.merchant_user_id == merchant.id,
                GatewayOrder.idempotency_key == idempotency_key,
            )
        )
        if existing is not None:
            if existing.amount_paise != amount_paise or existing.receipt != receipt:
                raise Conflict("Idempotency-Key was reused with different parameters")
            return existing, False
    order = GatewayOrder(
        public_id=public_id("order"),
        merchant_user_id=merchant.id,
        key_id=key_id,
        purpose=purpose,
        credit_account_id=credit_account_id or await merchant_credit_account(session, merchant),
        amount_paise=amount_paise,
        currency=currency,
        receipt=receipt,
        notes={k: str(v)[:256] for k, v in (notes or {}).items()},
        idempotency_key=idempotency_key,
        user_id=user_id,
    )
    session.add(order)
    merchant_id = merchant.id  # rollback expires ORM state; keep plain values
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        existing = await session.scalar(
            select(GatewayOrder).where(
                GatewayOrder.merchant_user_id == merchant_id,
                GatewayOrder.idempotency_key == idempotency_key,
            )
        )
        if existing is None:  # pragma: no cover
            raise
        return existing, False
    return order, True


async def get_order(session: AsyncSession, order_public_id: str) -> GatewayOrder:
    order = await session.scalar(
        select(GatewayOrder).where(GatewayOrder.public_id == order_public_id)
    )
    if order is None:
        raise NotFound("Order not found")
    return order


async def get_payment(
    session: AsyncSession, payment_public_id: str, lock: bool = False
) -> GatewayPayment:
    q = select(GatewayPayment).where(GatewayPayment.public_id == payment_public_id)
    if lock:
        q = q.with_for_update()
    p = await session.scalar(q)
    if p is None:
        raise NotFound("Payment not found")
    return p


async def merchant_vpa(session: AsyncSession, merchant: PspUser) -> str:
    from app.psp.service import primary_vpa

    return (await primary_vpa(session, merchant.id)).handle


async def checkout_view(session: AsyncSession, order: GatewayOrder) -> dict[str, Any]:
    merchant = await session.get(PspUser, order.merchant_user_id)
    assert merchant is not None
    vpa = await merchant_vpa(session, merchant)
    await expire_stale(session, order.id)
    payments = (
        (
            await session.execute(
                select(GatewayPayment)
                .where(GatewayPayment.order_id == order.id)
                .order_by(GatewayPayment.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return {
        "order": order_json(order),
        "merchant": {
            "name": merchant.full_name,
            "vpa": vpa,
            "category": merchant.merchant_category,
        },
        "upi_intent": build_intent(
            vpa,
            merchant.full_name or "Merchant",
            order.amount_paise,
            order.receipt or "Order",
            tr=order.public_id,
        ),
        "payments": [payment_json(p, order) for p in payments],
        "test_values": {
            "upi": list(SANDBOX_VPAS),
            "cards": {
                "4111 1111 1111 1111": "success (OTP step)",
                "4000 0000 0000 0002": "declined",
                "4000 0000 0000 0119": "timeout",
            },
            "otp": get_settings().demo_otp if get_settings().demo_mode else None,
        },
    }


# ---------------------------------------------------------------- payments


def luhn_ok(number: str) -> bool:
    digits = [int(c) for c in number][::-1]
    total = sum(digits[0::2]) + sum(sum(divmod(2 * d, 10)) for d in digits[1::2])
    return total % 10 == 0


@dataclass
class PayParams:
    method: str  # upi_collect / upi_qr / card / netbanking
    vpa: str | None = None
    card_number: str | None = None
    card_expiry: str | None = None
    card_cvv: str | None = None
    bank_code: str | None = None
    simulate: str | None = None  # success / failure / timeout
    contact: str | None = None  # payer mobile, optional (used for SMS)


async def start_payment(
    session: AsyncSession, order: GatewayOrder, params: PayParams
) -> GatewayPayment:
    s = get_settings()
    order = await session.get(GatewayOrder, order.id, with_for_update=True) or order
    if order.status == "paid":
        raise Conflict("Order is already paid")
    await expire_stale(session, order.id)
    order.attempts += 1
    order.status = "attempted"
    method = {"upi_collect": "upi", "upi_qr": "upi"}.get(params.method, params.method)
    if method not in {"upi", "card", "netbanking"}:
        raise AppError("Unsupported payment method")
    p = GatewayPayment(
        public_id=public_id("pay"),
        order_id=order.id,
        merchant_user_id=order.merchant_user_id,
        method=method,
        amount_paise=order.amount_paise,
        simulate=params.simulate,
        contact_mobile=params.contact,
        expires_at=utcnow() + timedelta(seconds=s.gateway_payment_timeout_seconds),
    )
    session.add(p)
    simulate = params.simulate
    if params.method == "upi_collect":
        vpa = (params.vpa or "").lower().strip()
        p.flow, p.vpa = "collect", vpa
        simulate = simulate or SANDBOX_VPAS.get(vpa)
        if simulate is None:
            from app.psp.service import create_collect

            merchant = await session.get(PspUser, order.merchant_user_id)
            assert merchant is not None
            cr = await create_collect(
                session,
                merchant,
                vpa,
                order.amount_paise,
                f"{merchant.full_name}: {order.receipt or order.public_id}",
                expiry_minutes=max(1, s.gateway_payment_timeout_seconds // 60),
            )
            p.collect_id = cr.id
            p.status = "pending"
    elif params.method == "upi_qr":
        p.flow, p.status = "qr", "pending"
    elif params.method == "card":
        number = "".join(c for c in (params.card_number or "") if c.isdigit())
        if len(number) < 12 or not luhn_ok(number):
            raise AppError("Card number is invalid")
        if not params.card_expiry or not params.card_cvv or len(params.card_cvv) not in (3, 4):
            raise AppError("Card expiry and CVV are required")
        p.flow, p.card_last4 = "otp", number[-4:]
        p.card_network = "NovaCard" if number.startswith("4") else "Meridian Pay"
        derived = TEST_CARDS.get(number, "success")
        p.simulate = simulate or derived
        if simulate is None and derived == "success":
            # Normal card flow: 3-D Secure style OTP step before capture.
            p.status = "requires_otp"
            p.otp_hash = hash_secret(s.demo_otp)
        else:
            simulate = simulate or derived
    elif params.method == "netbanking":
        from app.bank.service import get_bank

        bank = await get_bank(session, params.bank_code or "")
        p.flow, p.bank_code, p.status = "redirect", bank.code, "requires_bank_auth"
    await session.commit()
    if p.collect_id is not None:
        await alerts.notify_collects([p.collect_id])
    if p.status == "requires_otp":
        await alerts.notify_card_otp(p.id, s.demo_otp)
    if simulate:
        return await simulate_outcome(session, p.public_id, simulate)
    return p


async def simulate_outcome(
    session: AsyncSession, payment_public_id: str, outcome: str
) -> GatewayPayment:
    """Sandbox controls available on every method: success / failure / timeout."""
    p = await get_payment(session, payment_public_id, lock=True)
    if p.status in {"captured", "failed"}:
        return p
    if outcome == "success":
        await session.commit()
        sandbox = await internal_account(session, SANDBOX_PAYER)
        clearing = await internal_account(session, CARD_CLEARING)
        source = clearing if p.method == "card" else sandbox
        label = "Card network" if p.method == "card" else "Sandbox payer"
        return await _move_and_capture(session, p, source.id, label, None, "PNVA")
    if outcome == "failure":
        code = {"card": "card_declined", "netbanking": "bank_declined"}.get(
            p.method, "payment_declined"
        )
        return await _fail_payment(session, p, code, "Payment was declined (sandbox failure)")
    if outcome == "timeout":
        p.status = "pending"
        p.expires_at = utcnow() + timedelta(
            seconds=get_settings().gateway_simulated_timeout_seconds
        )
        await session.commit()
        return p
    raise AppError("simulate must be success, failure or timeout")


async def submit_otp(session: AsyncSession, payment_public_id: str, otp: str) -> GatewayPayment:
    p = await get_payment(session, payment_public_id, lock=True)
    if p.status != "requires_otp" or not p.otp_hash:
        raise Conflict("Payment is not waiting for an OTP")
    if not verify_secret(otp, p.otp_hash):
        raise AppError("Incorrect OTP")
    await session.commit()
    clearing = await internal_account(session, CARD_CLEARING)
    return await _move_and_capture(session, p, clearing.id, f"Card XX{p.card_last4}", None, "PNVA")


async def expire_stale(session: AsyncSession, order_id: uuid.UUID | None = None) -> int:
    q = select(GatewayPayment).where(
        GatewayPayment.status.in_(["pending", "requires_otp", "requires_bank_auth", "created"]),
        GatewayPayment.expires_at < utcnow(),
    )
    if order_id is not None:
        q = q.where(GatewayPayment.order_id == order_id)
    stale = (await session.execute(q)).scalars().all()
    for p in stale:
        p.status = "failed"
        p.error_code = "payment_timeout"
        p.error_description = "Payer did not complete the payment in time"
        await _queue_event(
            session, p.merchant_user_id, "payment.failed", await _payment_payload(session, p)
        )
    if stale:
        await session.commit()
    return len(stale)


async def _fail_payment(
    session: AsyncSession, p: GatewayPayment, code: str, desc: str
) -> GatewayPayment:
    p.status = "failed"
    p.error_code = code
    p.error_description = desc[:200]
    await _queue_event(
        session, p.merchant_user_id, "payment.failed", await _payment_payload(session, p)
    )
    await session.commit()
    _kick_delivery()
    return p


async def _move_and_capture(
    session: AsyncSession,
    p: GatewayPayment,
    source_account_id: uuid.UUID,
    payer_name: str,
    payer_user_id: uuid.UUID | None,
    payer_bank_code: str,
    payer_vpa: str | None = None,
    channel: str = "gateway",
    pin_verified_by: PspUser | None = None,
) -> GatewayPayment:
    """Move the money (idempotent on the payment id) and capture on success."""
    order = await session.get(GatewayOrder, p.order_id)
    assert order is not None
    merchant = await session.get(PspUser, order.merchant_user_id)
    credit = await session.get(Account, order.credit_account_id)
    assert merchant is not None and credit is not None
    payee_name = merchant.full_name or "Merchant"
    if order.purpose == "topup":
        payee_name = "PayNova Balance"
    payee_vpa = None if order.purpose == "topup" else await merchant_vpa(session, merchant)
    await session.commit()
    txn = await switch.execute(
        PaymentRequest(
            payer=Party(source_account_id, payer_name, payer_bank_code, payer_vpa, payer_user_id),
            payee=Party(
                credit.id,
                payee_name,
                credit.bank.code,
                payee_vpa,
                order.user_id if order.purpose == "topup" else merchant.id,
            ),
            amount_paise=p.amount_paise,
            txn_type=TxnType.topup if order.purpose == "topup" else TxnType.gateway,
            channel=channel,
            note=f"{order.receipt or order.public_id} via PayNova Checkout"[:120],
            category=merchant.merchant_category
            or ("wallet" if order.purpose == "topup" else "shopping"),
            initiator_user_id=payer_user_id,
            enforce_user_limits=pin_verified_by is not None,
            idempotency_scope="gateway",
            idempotency_key=p.public_id,
        )
    )
    p = await get_payment(session, p.public_id, lock=True)
    order = await session.get(
        GatewayOrder, p.order_id, with_for_update=True, populate_existing=True
    )
    assert order is not None
    p.txn_id = txn.id
    if txn.status != TxnStatus.success:
        return await _fail_payment(
            session, p, f"upi_{txn.failure_code}".lower(), txn.failure_reason or "Payment failed"
        )
    if p.status == "captured":
        return p
    p.status = "captured"
    p.captured_at = utcnow()
    order.amount_paid_paise = order.amount_paise
    order.status = "paid"
    payload = await _payment_payload(session, p)
    await _queue_event(session, p.merchant_user_id, "payment.captured", payload)
    await _queue_event(
        session, p.merchant_user_id, "order.paid", {**payload, "order": order_json(order)}
    )
    await session.commit()
    _kick_delivery()
    await alerts.notify_gateway_captured(p.id)
    return p


def signature_for(order: GatewayOrder, p: GatewayPayment) -> str | None:
    if order.key_id is None or p.status != "captured":
        return None
    return payment_signature(order.key_id, order.public_id, p.public_id)


# ---- UPI from the PayNova app (QR scan with tr=order id, or approving a gateway collect)


async def pay_order_from_app(
    session: AsyncSession,
    user: PspUser,
    order_public_id: str,
    linked_id: uuid.UUID,
    pin: str,
) -> tuple[GatewayPayment, Transaction | None]:
    from app.psp.service import get_linked, primary_vpa, verify_pin

    order = await get_order(session, order_public_id)
    if order.status == "paid":
        raise Conflict("Order is already paid")
    la = await get_linked(session, user, linked_id)
    await verify_pin(session, la, pin)
    p = await session.scalar(
        select(GatewayPayment)
        .where(
            GatewayPayment.order_id == order.id,
            GatewayPayment.flow == "qr",
            GatewayPayment.status == "pending",
        )
        .order_by(GatewayPayment.created_at.desc())
        .limit(1)
    )
    if p is None:
        p = await start_payment(session, order, PayParams(method="upi_qr"))
    vpa = (await primary_vpa(session, user.id)).handle
    p.vpa = vpa
    await session.commit()
    p = await _move_and_capture(
        session,
        p,
        la.account_id,
        user.full_name or user.mobile,
        user.id,
        la.account.bank.code,
        payer_vpa=vpa,
        channel="upi",
        pin_verified_by=user,
    )
    txn = await session.get(Transaction, p.txn_id) if p.txn_id else None
    return p, txn


async def gateway_payee_for_collect(
    session: AsyncSession, cr: CollectRequest
) -> GatewayPayment | None:
    return await session.scalar(select(GatewayPayment).where(GatewayPayment.collect_id == cr.id))


async def pay_gateway_collect(
    session: AsyncSession, user: PspUser, cr: CollectRequest, linked_id: uuid.UUID, pin: str
) -> Transaction:
    from app.psp.service import get_linked, verify_pin

    p = await gateway_payee_for_collect(session, cr)
    assert p is not None
    la = await get_linked(session, user, linked_id)
    await verify_pin(session, la, pin)
    if p.status not in {"pending"}:
        raise Conflict("This payment request is no longer active")
    p = await _move_and_capture(
        session,
        p,
        la.account_id,
        user.full_name or user.mobile,
        user.id,
        la.account.bank.code,
        payer_vpa=cr.payer_vpa,
        channel="upi",
        pin_verified_by=user,
    )
    txn = await session.get(Transaction, p.txn_id)
    assert txn is not None
    return txn


async def on_collect_declined(cr: CollectRequest) -> None:
    async with get_sessionmaker()() as session:
        p = await gateway_payee_for_collect(session, cr)
        if p is not None and p.status == "pending":
            await _fail_payment(session, p, "payment_declined", "Payer declined the UPI request")


# ---- netbanking: the payer approves inside their bank's portal


async def netbanking_approve(
    session: AsyncSession, customer: BankCustomer, payment_public_id: str, account_id: uuid.UUID
) -> GatewayPayment:
    p = await get_payment(session, payment_public_id)
    if p.status != "requires_bank_auth":
        raise Conflict("Payment is not waiting for bank authorisation")
    acct = await session.get(Account, account_id)
    if acct is None or acct.customer_id != customer.id:
        raise NotFound("Account not found")
    if p.bank_code != acct.bank.code:
        raise AppError("Payment was started for a different bank")
    await session.commit()
    return await _move_and_capture(
        session, p, acct.id, customer.full_name, None, acct.bank.code, channel="netbanking"
    )


async def netbanking_decline(session: AsyncSession, payment_public_id: str) -> GatewayPayment:
    p = await get_payment(session, payment_public_id, lock=True)
    if p.status != "requires_bank_auth":
        raise Conflict("Payment is not waiting for bank authorisation")
    return await _fail_payment(session, p, "bank_declined", "Customer cancelled at the bank")


# ---------------------------------------------------------------- refunds


async def refund(
    session: AsyncSession,
    merchant_id: uuid.UUID,
    payment_public_id: str,
    amount_paise: int | None,
    notes: dict[str, Any] | None = None,
) -> GatewayRefund:
    """Full or partial refund. The payment row is locked and the refundable amount checked, so
    concurrent refunds can never exceed the captured amount (a CHECK constraint backs this)."""
    p = await get_payment(session, payment_public_id, lock=True)
    if p.merchant_user_id != merchant_id:
        raise NotFound("Payment not found")
    if p.status != "captured" or p.txn_id is None:
        raise AppError("Only captured payments can be refunded")
    remaining = p.amount_paise - p.refunded_paise
    amount = amount_paise if amount_paise is not None else remaining
    if amount <= 0:
        raise AppError("Refund amount must be positive")
    if amount > remaining:
        raise AppError(f"Refund exceeds the refundable amount ({remaining} paise)")
    original = await session.get(Transaction, p.txn_id)
    assert original is not None and original.payer_account_id and original.payee_account_id
    rf = GatewayRefund(
        public_id=public_id("rfnd"),
        payment_id=p.id,
        amount_paise=amount,
        notes={k: str(v) for k, v in (notes or {}).items()},
    )
    p.refunded_paise += amount  # reserve while the row is locked
    session.add(rf)
    await session.commit()
    payee_acct = await session.get(Account, original.payer_account_id)
    payer_acct = await session.get(Account, original.payee_account_id)
    assert payee_acct is not None and payer_acct is not None
    txn = await switch.execute(
        PaymentRequest(
            payer=Party(
                payer_acct.id,
                original.payee_name or "Merchant",
                payer_acct.bank.code,
                original.payee_vpa,
                original.payee_user_id,
            ),
            payee=Party(
                payee_acct.id,
                original.payer_name or "Customer",
                payee_acct.bank.code,
                original.payer_vpa,
                original.payer_user_id,
            ),
            amount_paise=amount,
            txn_type=TxnType.refund,
            channel="gateway",
            note=f"Refund {rf.public_id} for {p.public_id}",
            category="refund",
            enforce_user_limits=False,
            idempotency_scope="gateway-refund",
            idempotency_key=rf.public_id,
        )
    )
    p = await get_payment(session, payment_public_id, lock=True)
    rf = await session.get(GatewayRefund, rf.id, populate_existing=True) or rf
    rf.txn_id = txn.id
    if txn.status != TxnStatus.success:
        p.refunded_paise -= amount
        rf.status = "failed"
        await session.commit()
        raise PaymentError(
            txn.failure_code or "U30", "Refund failed: " + (txn.failure_reason or "")
        )
    rf.status = "processed"
    await _queue_event(
        session,
        merchant_id,
        "refund.processed",
        {"refund": refund_json(rf, p), "payment": payment_json(p)},
    )
    await session.commit()
    _kick_delivery()
    await alerts.notify_gateway_refund(rf.id)
    return rf


# ---------------------------------------------------------------- settlements


async def settlements(
    session: AsyncSession, merchant_id: uuid.UUID, days: int = 30
) -> list[dict[str, Any]]:
    since = utcnow() - timedelta(days=days)
    day = func.date_trunc("day", GatewayPayment.captured_at)
    gross_rows = (
        await session.execute(
            select(day.label("d"), func.count(), func.sum(GatewayPayment.amount_paise))
            .where(
                GatewayPayment.merchant_user_id == merchant_id,
                GatewayPayment.status == "captured",
                GatewayPayment.captured_at >= since,
            )
            .group_by("d")
        )
    ).all()
    rday = func.date_trunc("day", GatewayRefund.created_at)
    refund_rows = (
        await session.execute(
            select(rday.label("d"), func.sum(GatewayRefund.amount_paise))
            .join(GatewayPayment, GatewayPayment.id == GatewayRefund.payment_id)
            .where(
                GatewayPayment.merchant_user_id == merchant_id,
                GatewayRefund.status == "processed",
                GatewayRefund.created_at >= since,
            )
            .group_by("d")
        )
    ).all()
    out: dict[str, dict[str, Any]] = {}
    for d, count, gross in gross_rows:
        key = d.date().isoformat()
        out[key] = {"date": key, "payments": int(count), "gross": int(gross or 0), "refunds": 0}
    for d, amount in refund_rows:
        key = d.date().isoformat()
        out.setdefault(key, {"date": key, "payments": 0, "gross": 0, "refunds": 0})
        out[key]["refunds"] = int(amount or 0)
    rows = sorted(out.values(), key=lambda r: r["date"], reverse=True)
    for r in rows:
        r["fees"] = 0  # sandbox: zero MDR, settled to the merchant account at capture (T+0)
        r["net"] = r["gross"] - r["refunds"] - r["fees"]
        r["status"] = "settled"
        r["id"] = "setl_" + r["date"].replace("-", "")
    return rows


# ---------------------------------------------------------------- webhooks


async def _payment_payload(session: AsyncSession, p: GatewayPayment) -> dict[str, Any]:
    order = await session.get(GatewayOrder, p.order_id)
    return {"payment": payment_json(p, order)}


async def _queue_event(
    session: AsyncSession, merchant_id: uuid.UUID, event: str, payload: dict[str, Any]
) -> None:
    endpoints = (
        (
            await session.execute(
                select(WebhookEndpoint).where(
                    WebhookEndpoint.merchant_user_id == merchant_id,
                    WebhookEndpoint.active.is_(True),
                )
            )
        )
        .scalars()
        .all()
    )
    event_id = public_id("evt")
    for ep in endpoints:
        if ep.events and event not in ep.events:
            continue
        session.add(
            WebhookDelivery(
                endpoint_id=ep.id,
                event_id=event_id,
                event=event,
                payload={
                    "id": event_id,
                    "entity": "event",
                    "event": event,
                    "payload": payload,
                    "created_at": int(utcnow().timestamp()),
                },
                next_attempt_at=utcnow(),
            )
        )


def sign_webhook(secret: str, body: bytes) -> str:
    return hmac_sha256_hex(secret, body)


def backoff_seconds(attempt: int) -> int:
    return int(min(3600, 10 * (3 ** (attempt - 1))))


async def deliver(
    session: AsyncSession, delivery: WebhookDelivery, client: httpx.AsyncClient
) -> None:
    s = get_settings()
    ep = await session.get(WebhookEndpoint, delivery.endpoint_id)
    assert ep is not None
    body = json.dumps(delivery.payload, separators=(",", ":"), sort_keys=True).encode()
    delivery.attempts += 1
    try:
        r = await client.post(
            ep.url,
            content=body,
            timeout=s.webhook_timeout_seconds,
            headers={
                "Content-Type": "application/json",
                "X-PayNova-Signature": sign_webhook(ep.secret, body),
                "X-PayNova-Event-Id": delivery.event_id,
                "X-PayNova-Event": delivery.event,
                "User-Agent": "PayNova-Webhooks/1.0",
            },
        )
        delivery.last_status_code = r.status_code
        ok = 200 <= r.status_code < 300
        delivery.last_error = None if ok else f"HTTP {r.status_code}"
    except httpx.HTTPError as e:
        ok = False
        delivery.last_status_code = None
        delivery.last_error = f"{type(e).__name__}: {e}"[:300]
    if ok:
        delivery.status = "delivered"
        delivery.delivered_at = utcnow()
        delivery.next_attempt_at = None
    elif delivery.attempts >= s.webhook_max_attempts:
        delivery.status = "failed"
        delivery.next_attempt_at = None
    else:
        delivery.status = "retrying"
        delivery.next_attempt_at = utcnow() + timedelta(seconds=backoff_seconds(delivery.attempts))


async def deliver_due(limit: int = 50) -> int:
    """Send due webhook deliveries (first attempts and retries with exponential backoff)."""
    async with get_sessionmaker()() as session:
        due = (
            (
                await session.execute(
                    select(WebhookDelivery)
                    .where(
                        WebhookDelivery.status.in_(["pending", "retrying"]),
                        WebhookDelivery.next_attempt_at <= utcnow(),
                    )
                    .order_by(WebhookDelivery.next_attempt_at)
                    .limit(limit)
                    .with_for_update(skip_locked=True)
                )
            )
            .scalars()
            .all()
        )
        if not due:
            return 0
        async with httpx.AsyncClient() as client:
            for d in due:
                await deliver(session, d, client)
        await session.commit()
        return len(due)


_bg_tasks: set[asyncio.Task[int]] = set()


def _kick_delivery() -> None:
    """Deliver webhooks right away in the background (the scheduler retries failures)."""
    if get_settings().environment == "test":
        return
    with contextlib.suppress(RuntimeError):
        task = asyncio.get_running_loop().create_task(deliver_due())
        _bg_tasks.add(task)
        task.add_done_callback(_bg_tasks.discard)


async def redeliver(
    session: AsyncSession, merchant_id: uuid.UUID, delivery_id: uuid.UUID
) -> WebhookDelivery:
    d = await session.get(WebhookDelivery, delivery_id)
    ep = await session.get(WebhookEndpoint, d.endpoint_id) if d else None
    if d is None or ep is None or ep.merchant_user_id != merchant_id:
        raise NotFound("Delivery not found")
    d.status = "pending"
    d.next_attempt_at = utcnow()
    await session.commit()
    _kick_delivery()
    return d
