"""Add money to PayNova Balance through the configured gateway (demo sandbox by default,
Razorpay when GATEWAY_PROVIDER=razorpay and keys are set)."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.bank.service import RAZORPAY_CLEARING, internal_account
from app.bootstrap import wallet_merchant
from app.config import get_settings
from app.errors import AppError, NotFound, PaymentError
from app.gateway import service as gw
from app.gateway.razorpay import RazorpayClient
from app.models import GatewayOrder, GatewayPayment, PspUser, TxnStatus, TxnType, utcnow
from app.psp.service import ensure_wallet
from app.switch import service as switch
from app.switch.service import Party, PaymentRequest


async def create_topup(
    session: AsyncSession, user: PspUser, amount_paise: int, idempotency_key: str | None
) -> dict[str, Any]:
    s = get_settings()
    wallet = await ensure_wallet(session, user)
    if wallet.balance_paise + amount_paise > s.wallet_max_balance_paise:
        raise PaymentError(
            "Z8", f"PayNova Balance cannot exceed Rs {s.wallet_max_balance_paise // 100:,}"
        )
    if amount_paise < 100:
        raise AppError("Minimum top-up is Rs 1")
    merchant, key_id = await wallet_merchant(session)
    idem = f"topup:{user.id}:{idempotency_key}" if idempotency_key else None
    if s.razorpay_enabled:
        client = RazorpayClient.from_settings()
        if idem:
            existing = await session.scalar(
                select(GatewayOrder).where(
                    GatewayOrder.merchant_user_id == merchant.id,
                    GatewayOrder.idempotency_key == idem,
                )
            )
            if existing is not None:
                return _razorpay_body(existing, client.key_id, user)
        rzp = await client.create_order(
            amount_paise, f"topup-{utcnow():%Y%m%d%H%M%S}", {"user": str(user.id)}
        )
        order = GatewayOrder(
            public_id=gw.public_id("order"),
            provider="razorpay",
            provider_order_id=rzp["id"],
            merchant_user_id=merchant.id,
            purpose="topup",
            credit_account_id=wallet.id,
            amount_paise=amount_paise,
            receipt=rzp.get("receipt"),
            user_id=user.id,
            idempotency_key=idem,
        )
        session.add(order)
        await session.commit()
        return _razorpay_body(order, client.key_id, user)
    order, _ = await gw.create_order(
        session,
        merchant,
        amount_paise=amount_paise,
        receipt="Add money to PayNova Balance",
        notes={"purpose": "topup"},
        idempotency_key=idem,
        key_id=key_id,
        purpose="topup",
        credit_account_id=wallet.id,
        user_id=user.id,
    )
    return {
        "provider": "demo",
        "order_id": order.public_id,
        "key_id": key_id,
        "amount": order.amount_paise,
        "currency": "INR",
        "checkout_url": f"/checkout/{order.public_id}?key_id={key_id}",
    }


def _razorpay_body(order: GatewayOrder, key_id: str, user: PspUser) -> dict[str, Any]:
    return {
        "provider": "razorpay",
        "order_id": order.provider_order_id,
        "key_id": key_id,
        "amount": order.amount_paise,
        "currency": "INR",
        "name": "PayNova",
        "description": "Add money to PayNova Balance",
        "prefill": {"contact": user.mobile, "name": user.full_name or ""},
    }


async def verify_topup(
    session: AsyncSession, user: PspUser, order_id: str, payment_id: str, signature: str
) -> dict[str, Any]:
    order = await session.scalar(
        select(GatewayOrder).where(
            (GatewayOrder.public_id == order_id) | (GatewayOrder.provider_order_id == order_id)
        )
    )
    if order is None or order.user_id != user.id or order.purpose != "topup":
        raise NotFound("Top-up order not found")
    if order.provider == "razorpay":
        client = RazorpayClient.from_settings()
        if not client.verify_payment_signature(order_id, payment_id, signature):
            raise AppError("Payment signature verification failed")
        await credit_razorpay(session, order, payment_id)
    else:
        p = await gw.get_payment(session, payment_id)
        if p.order_id != order.id or order.key_id is None:
            raise AppError("Payment does not belong to this order")
        expected = gw.payment_signature(order.key_id, order.public_id, p.public_id)
        if p.status != "captured" or not gw.constant_time_eq(expected, signature):
            raise AppError("Payment signature verification failed")
    wallet = await ensure_wallet(session, user)
    await session.refresh(wallet)
    return {"status": "paid", "wallet_balance_paise": wallet.balance_paise}


async def credit_razorpay(
    session: AsyncSession, order: GatewayOrder, payment_id: str
) -> GatewayPayment:
    """Idempotently credit the wallet for a captured Razorpay payment (verify + webhook)."""
    existing = await session.scalar(
        select(GatewayPayment).where(GatewayPayment.public_id == payment_id)
    )
    if existing is not None and existing.status == "captured":
        return existing
    clearing = await internal_account(session, RAZORPAY_CLEARING)
    user = await session.get(PspUser, order.user_id)
    assert user is not None
    await session.commit()
    txn = await switch.execute(
        PaymentRequest(
            payer=Party(clearing.id, "Razorpay", "PNVA"),
            payee=Party(order.credit_account_id, "PayNova Balance", "PNVA", None, user.id),
            amount_paise=order.amount_paise,
            txn_type=TxnType.topup,
            channel="gateway",
            note="Add money via Razorpay",
            category="wallet",
            enforce_user_limits=False,
            idempotency_scope="razorpay",
            idempotency_key=payment_id,
        )
    )
    if txn.status != TxnStatus.success:
        raise PaymentError(txn.failure_code or "U30", txn.failure_reason)
    p = existing or GatewayPayment(
        public_id=payment_id,
        order_id=order.id,
        merchant_user_id=order.merchant_user_id,
        method="razorpay",
        amount_paise=order.amount_paise,
    )
    p.status, p.txn_id, p.captured_at = "captured", txn.id, utcnow()
    session.add(p)
    order = await session.get(GatewayOrder, order.id, populate_existing=True) or order
    order.status, order.amount_paid_paise, order.provider_order_id = (
        "paid",
        order.amount_paise,
        order.provider_order_id,
    )
    try:
        await session.commit()
    except Exception:  # pragma: no cover - concurrent verify+webhook: the other one won
        await session.rollback()
        p2 = await session.scalar(
            select(GatewayPayment).where(GatewayPayment.public_id == payment_id)
        )
        assert p2 is not None
        return p2
    return p


async def refund_razorpay(
    session: AsyncSession, order: GatewayOrder, amount_paise: int | None
) -> dict[str, Any]:
    p = await session.scalar(
        select(GatewayPayment).where(
            GatewayPayment.order_id == order.id, GatewayPayment.status == "captured"
        )
    )
    if p is None:
        raise AppError("No captured payment to refund")
    amount = amount_paise or (p.amount_paise - p.refunded_paise)
    if amount <= 0 or amount > p.amount_paise - p.refunded_paise:
        raise AppError("Refund exceeds the refundable amount")
    client = RazorpayClient.from_settings()
    remote = await client.refund(p.public_id, amount)
    rf = await gw.refund(
        session,
        order.merchant_user_id,
        p.public_id,
        amount,
        {"razorpay_refund": remote.get("id", "")},
    )
    rf.provider_refund_id = remote.get("id")
    await session.commit()
    return {
        "refund_id": rf.public_id,
        "provider_refund_id": rf.provider_refund_id,
        "amount": amount,
    }
