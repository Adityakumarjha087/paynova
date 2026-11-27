"""PayNova Checkout: merchant REST API (/gateway/v1, HTTP Basic key_id:secret), hosted
checkout endpoints (/api/gateway/checkout), merchant console (/api/merchant) and the optional
Razorpay webhook."""

from __future__ import annotations

import secrets
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Request
from fastapi.security import HTTPBasic, HTTPBasicCredentials
from sqlalchemy import func, select

from app import schemas as S
from app.audit import audit
from app.config import get_settings
from app.deps import MerchantDep, SessionDep
from app.errors import AppError, NotFound, Unauthorized
from app.gateway import service as gw
from app.gateway.razorpay import verify_webhook_signature
from app.models import (
    GatewayOrder,
    GatewayPayment,
    GatewayRefund,
    MerchantKey,
    PspUser,
    WebhookDelivery,
    WebhookEndpoint,
    utcnow,
)

api = APIRouter(prefix="/gateway/v1", tags=["Gateway API (merchant server)"])
checkout = APIRouter(prefix="/api/gateway", tags=["Gateway hosted checkout"])
console = APIRouter(prefix="/api/merchant", tags=["Merchant console"])
basic = HTTPBasic(auto_error=False)


async def merchant_from_key(
    session: SessionDep, creds: Annotated[HTTPBasicCredentials | None, Depends(basic)]
) -> tuple[PspUser, MerchantKey]:
    if creds is None:
        raise Unauthorized("Use HTTP Basic auth with key_id:key_secret")
    return await gw.authenticate_key(session, creds.username, creds.password)


KeyAuth = Annotated[tuple[PspUser, MerchantKey], Depends(merchant_from_key)]


async def _merchant_order(session: SessionDep, merchant: PspUser, order_id: str) -> GatewayOrder:
    order = await gw.get_order(session, order_id)
    if order.merchant_user_id != merchant.id:
        raise NotFound("Order not found")
    return order


async def _merchant_payment(
    session: SessionDep, merchant: PspUser, payment_id: str
) -> GatewayPayment:
    p = await gw.get_payment(session, payment_id)
    if p.merchant_user_id != merchant.id:
        raise NotFound("Payment not found")
    return p


# ---------------------------------------------------------------- merchant server API


@api.post("/orders", summary="Create an order (amount in paise). Idempotent with Idempotency-Key")
async def create_order(
    body: S.GatewayOrderCreate,
    session: SessionDep,
    auth: KeyAuth,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key", max_length=80)] = None,
) -> dict[str, Any]:
    merchant, key = auth
    order, _ = await gw.create_order(
        session,
        merchant,
        amount_paise=body.amount,
        currency=body.currency,
        receipt=body.receipt,
        notes=body.notes,
        idempotency_key=idempotency_key,
        key_id=key.key_id,
    )
    return gw.order_json(order)


@api.get("/orders/{order_id}")
async def get_order(order_id: str, session: SessionDep, auth: KeyAuth) -> dict[str, Any]:
    return gw.order_json(await _merchant_order(session, auth[0], order_id))


@api.get("/orders/{order_id}/payments")
async def order_payments(order_id: str, session: SessionDep, auth: KeyAuth) -> dict[str, Any]:
    order = await _merchant_order(session, auth[0], order_id)
    rows = (
        (
            await session.execute(
                select(GatewayPayment)
                .where(GatewayPayment.order_id == order.id)
                .order_by(GatewayPayment.created_at)
            )
        )
        .scalars()
        .all()
    )
    return {
        "entity": "collection",
        "count": len(rows),
        "items": [gw.payment_json(p, order) for p in rows],
    }


@api.get("/payments/{payment_id}")
async def get_payment(payment_id: str, session: SessionDep, auth: KeyAuth) -> dict[str, Any]:
    p = await _merchant_payment(session, auth[0], payment_id)
    return gw.payment_json(p, await session.get(GatewayOrder, p.order_id))


@api.post("/payments/{payment_id}/refund", summary="Full or partial refund")
async def refund_payment(
    payment_id: str, body: S.GatewayRefundCreate, session: SessionDep, auth: KeyAuth
) -> dict[str, Any]:
    merchant, _ = auth
    rf = await gw.refund(session, merchant.id, payment_id, body.amount, body.notes)
    p = await gw.get_payment(session, payment_id)
    return gw.refund_json(rf, p)


@api.get("/refunds/{refund_id}")
async def get_refund(refund_id: str, session: SessionDep, auth: KeyAuth) -> dict[str, Any]:
    rf = await session.scalar(select(GatewayRefund).where(GatewayRefund.public_id == refund_id))
    p = await session.get(GatewayPayment, rf.payment_id) if rf else None
    if rf is None or p is None or p.merchant_user_id != auth[0].id:
        raise NotFound("Refund not found")
    return gw.refund_json(rf, p)


@api.get("/settlements")
async def api_settlements(session: SessionDep, auth: KeyAuth) -> dict[str, Any]:
    rows = await gw.settlements(session, auth[0].id)
    return {"entity": "collection", "count": len(rows), "items": rows}


# ---------------------------------------------------------------- hosted checkout (public)


@checkout.get("/config", summary="Gateway provider and sandbox test values")
async def gateway_config() -> dict[str, Any]:
    s = get_settings()
    return {
        "provider": s.gateway_provider,
        "razorpay_key_id": s.razorpay_key_id if s.razorpay_enabled else None,
        "sandbox": {
            "upi": list(gw.SANDBOX_VPAS),
            "cards": list(gw.TEST_CARDS),
            "otp": s.demo_otp if s.demo_mode else None,
        },
    }


@checkout.get("/checkout/orders/{order_id}")
async def checkout_order(
    order_id: str, session: SessionDep, key_id: str | None = None
) -> dict[str, Any]:
    order = await gw.get_order(session, order_id)
    if order.key_id and key_id and key_id != order.key_id:
        raise NotFound("Order not found")
    return await gw.checkout_view(session, order)


@checkout.post("/checkout/orders/{order_id}/pay")
async def checkout_pay(order_id: str, body: S.CheckoutPay, session: SessionDep) -> dict[str, Any]:
    order = await gw.get_order(session, order_id)
    p = await gw.start_payment(
        session,
        order,
        gw.PayParams(
            method=body.method,
            vpa=body.vpa,
            card_number=body.card_number,
            card_expiry=body.card_expiry,
            card_cvv=body.card_cvv,
            bank_code=body.bank_code,
            simulate=body.simulate,
            contact=body.contact,
        ),
    )
    return await _checkout_payment(session, p)


async def _checkout_payment(session: SessionDep, p: GatewayPayment) -> dict[str, Any]:
    order = await session.get(GatewayOrder, p.order_id, populate_existing=True)
    assert order is not None
    body = gw.payment_json(p, order)
    sig = gw.signature_for(order, p)
    if sig:
        body["signature"] = sig  # what the client hands back to the merchant server
    if p.status == "requires_bank_auth":
        body["bank_redirect"] = f"/bank/{p.bank_code}/pay/{p.public_id}"
    return body


@checkout.get("/checkout/payments/{payment_id}")
async def checkout_status(payment_id: str, session: SessionDep) -> dict[str, Any]:
    p = await gw.get_payment(session, payment_id)
    await gw.expire_stale(session, p.order_id)
    return await _checkout_payment(session, await gw.get_payment(session, payment_id))


@checkout.post("/checkout/payments/{payment_id}/otp")
async def checkout_otp(payment_id: str, body: S.CheckoutOtp, session: SessionDep) -> dict[str, Any]:
    return await _checkout_payment(session, await gw.submit_otp(session, payment_id, body.otp))


@checkout.post("/checkout/payments/{payment_id}/simulate", summary="Sandbox: force an outcome")
async def checkout_simulate(
    payment_id: str, body: S.CheckoutSimulate, session: SessionDep
) -> dict[str, Any]:
    return await _checkout_payment(
        session, await gw.simulate_outcome(session, payment_id, body.outcome)
    )


@checkout.post("/razorpay/webhook", summary="Razorpay webhook (signature verified, idempotent)")
async def razorpay_webhook(request: Request, session: SessionDep) -> dict[str, str]:
    from app.gateway.topup import credit_razorpay

    raw = await request.body()
    if not verify_webhook_signature(raw, request.headers.get("x-razorpay-signature", "")):
        raise Unauthorized("Invalid webhook signature")
    event = await request.json()
    if event.get("event") in {"payment.captured", "order.paid"}:
        entity = event.get("payload", {}).get("payment", {}).get("entity", {})
        order = await session.scalar(
            select(GatewayOrder).where(GatewayOrder.provider_order_id == entity.get("order_id"))
        )
        if order is not None and entity.get("id"):
            await credit_razorpay(session, order, entity["id"])
    return {"status": "ok"}


# ---------------------------------------------------------------- merchant console (JWT)


@console.get("/overview")
async def overview(session: SessionDep, merchant: MerchantDep) -> dict[str, Any]:
    captured = (
        await session.execute(
            select(
                func.count(),
                func.coalesce(func.sum(GatewayPayment.amount_paise), 0),
                func.coalesce(func.sum(GatewayPayment.refunded_paise), 0),
            ).where(
                GatewayPayment.merchant_user_id == merchant.id, GatewayPayment.status == "captured"
            )
        )
    ).one()
    failed = await session.scalar(
        select(func.count()).where(
            GatewayPayment.merchant_user_id == merchant.id, GatewayPayment.status == "failed"
        )
    )
    methods = (
        await session.execute(
            select(GatewayPayment.method, func.count())
            .where(
                GatewayPayment.merchant_user_id == merchant.id, GatewayPayment.status == "captured"
            )
            .group_by(GatewayPayment.method)
        )
    ).all()
    vpa = await gw.merchant_vpa(session, merchant)
    total = int(captured[0]) + int(failed or 0)
    return {
        "merchant": {
            "name": merchant.full_name,
            "vpa": vpa,
            "category": merchant.merchant_category,
        },
        "captured_count": int(captured[0]),
        "captured_paise": int(captured[1]),
        "refunded_paise": int(captured[2]),
        "failed_count": int(failed or 0),
        "success_rate": round(int(captured[0]) / total * 100, 1) if total else None,
        "by_method": {m: int(c) for m, c in methods},
    }


@console.get("/keys")
async def keys(session: SessionDep, merchant: MerchantDep) -> list[dict[str, Any]]:
    rows = (
        (
            await session.execute(
                select(MerchantKey)
                .where(MerchantKey.merchant_user_id == merchant.id)
                .order_by(MerchantKey.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(k.id),
            "key_id": k.key_id,
            "mode": k.mode,
            "status": k.status,
            "created_at": k.created_at.isoformat(),
        }
        for k in rows
    ]


@console.post("/keys", status_code=201, summary="Generate an API key pair (secret shown once)")
async def new_key(session: SessionDep, merchant: MerchantDep) -> dict[str, Any]:
    key, secret = await gw.create_key(session, merchant)
    audit(session, "psp", merchant.id, "gateway.key_created", key.key_id)
    await session.commit()
    return {"key_id": key.key_id, "key_secret": secret, "mode": key.mode}


@console.post("/keys/{key_id}/revoke")
async def revoke_key(key_id: str, session: SessionDep, merchant: MerchantDep) -> dict[str, str]:
    key = await session.scalar(
        select(MerchantKey).where(
            MerchantKey.key_id == key_id, MerchantKey.merchant_user_id == merchant.id
        )
    )
    if key is None:
        raise NotFound("Key not found")
    key.status, key.revoked_at = "revoked", utcnow()
    audit(session, "psp", merchant.id, "gateway.key_revoked", key.key_id)
    await session.commit()
    return {"key_id": key.key_id, "status": key.status}


@console.get("/webhooks")
async def webhooks(session: SessionDep, merchant: MerchantDep) -> list[dict[str, Any]]:
    rows = (
        (
            await session.execute(
                select(WebhookEndpoint).where(WebhookEndpoint.merchant_user_id == merchant.id)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(w.id),
            "url": w.url,
            "events": w.events,
            "active": w.active,
            "secret_hint": w.secret[:6] + "...",
        }
        for w in rows
    ]


@console.post("/webhooks", status_code=201, summary="Add a webhook endpoint (secret shown once)")
async def add_webhook(
    body: S.WebhookCreate, session: SessionDep, merchant: MerchantDep
) -> dict[str, Any]:
    bad = [e for e in body.events if e not in gw.WEBHOOK_EVENTS]
    if bad:
        raise AppError(f"Unknown events: {', '.join(bad)}")
    ep = WebhookEndpoint(
        merchant_user_id=merchant.id,
        url=body.url,
        events=body.events,
        secret="whsec_" + secrets.token_urlsafe(24),
    )
    session.add(ep)
    await session.commit()
    return {"id": str(ep.id), "url": ep.url, "events": ep.events, "secret": ep.secret}


@console.delete("/webhooks/{webhook_id}", status_code=204)
async def delete_webhook(webhook_id: uuid.UUID, session: SessionDep, merchant: MerchantDep) -> None:
    ep = await session.get(WebhookEndpoint, webhook_id)
    if ep is None or ep.merchant_user_id != merchant.id:
        raise NotFound("Webhook not found")
    await session.delete(ep)
    await session.commit()


@console.get("/webhook-deliveries")
async def deliveries(session: SessionDep, merchant: MerchantDep) -> list[dict[str, Any]]:
    rows = (
        await session.execute(
            select(WebhookDelivery, WebhookEndpoint.url)
            .join(WebhookEndpoint, WebhookEndpoint.id == WebhookDelivery.endpoint_id)
            .where(WebhookEndpoint.merchant_user_id == merchant.id)
            .order_by(WebhookDelivery.created_at.desc())
            .limit(100)
        )
    ).all()
    return [
        {
            "id": str(d.id),
            "event_id": d.event_id,
            "event": d.event,
            "url": url,
            "status": d.status,
            "attempts": d.attempts,
            "last_status_code": d.last_status_code,
            "last_error": d.last_error,
            "next_attempt_at": d.next_attempt_at.isoformat() if d.next_attempt_at else None,
            "created_at": d.created_at.isoformat(),
        }
        for d, url in rows
    ]


@console.post("/webhook-deliveries/{delivery_id}/retry")
async def retry_delivery(
    delivery_id: uuid.UUID, session: SessionDep, merchant: MerchantDep
) -> dict[str, str]:
    d = await gw.redeliver(session, merchant.id, delivery_id)
    return {"id": str(d.id), "status": d.status}


@console.get("/orders")
async def orders(session: SessionDep, merchant: MerchantDep) -> list[dict[str, Any]]:
    rows = (
        (
            await session.execute(
                select(GatewayOrder)
                .where(GatewayOrder.merchant_user_id == merchant.id)
                .order_by(GatewayOrder.created_at.desc())
                .limit(100)
            )
        )
        .scalars()
        .all()
    )
    return [gw.order_json(o) for o in rows]


@console.get("/payments")
async def payments(session: SessionDep, merchant: MerchantDep) -> list[dict[str, Any]]:
    rows = (
        await session.execute(
            select(GatewayPayment, GatewayOrder)
            .join(GatewayOrder, GatewayOrder.id == GatewayPayment.order_id)
            .where(GatewayPayment.merchant_user_id == merchant.id)
            .order_by(GatewayPayment.created_at.desc())
            .limit(100)
        )
    ).all()
    return [gw.payment_json(p, o) for p, o in rows]


@console.post("/payments/{payment_id}/refund")
async def console_refund(
    payment_id: str, body: S.GatewayRefundCreate, session: SessionDep, merchant: MerchantDep
) -> dict[str, Any]:
    rf = await gw.refund(session, merchant.id, payment_id, body.amount, body.notes)
    audit(session, "psp", merchant.id, "gateway.refund", payment_id, amount=rf.amount_paise)
    await session.commit()
    return gw.refund_json(rf, await gw.get_payment(session, payment_id))


@console.get("/refunds")
async def refunds(session: SessionDep, merchant: MerchantDep) -> list[dict[str, Any]]:
    rows = (
        await session.execute(
            select(GatewayRefund, GatewayPayment)
            .join(GatewayPayment, GatewayPayment.id == GatewayRefund.payment_id)
            .where(GatewayPayment.merchant_user_id == merchant.id)
            .order_by(GatewayRefund.created_at.desc())
        )
    ).all()
    return [gw.refund_json(r, p) for r, p in rows]


@console.get("/settlements")
async def console_settlements(session: SessionDep, merchant: MerchantDep) -> list[dict[str, Any]]:
    return await gw.settlements(session, merchant.id)
