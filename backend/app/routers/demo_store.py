"""Demo Store: a sample merchant integrating PayNova Checkout exactly like an external client
would (server creates the order with its API key, verifies the signature, consumes webhooks)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy import select

from app import schemas as S
from app.deps import SessionDep
from app.errors import AppError, NotFound, Unauthorized
from app.gateway import service as gw
from app.models import DemoStoreOrder, MerchantKey, PspUser, WebhookEndpoint

router = APIRouter(prefix="/api/demo-store", tags=["Demo Store (sample merchant)"])
STORE_MOBILE = "6000000002"
PRODUCTS = {
    "aurora-lamp": {
        "name": "Aurora Desk Lamp",
        "price_paise": 1_499_00,
        "emoji": "lamp",
        "description": "Warm LED desk lamp with three brightness levels.",
    },
    "kaveri-mug": {
        "name": "Kaveri Clay Mug",
        "price_paise": 349_00,
        "emoji": "mug",
        "description": "Hand-thrown terracotta mug, 300 ml.",
    },
    "nova-notebook": {
        "name": "Nova Dot-Grid Notebook",
        "price_paise": 249_00,
        "emoji": "notebook",
        "description": "A5, 160 pages, lay-flat binding.",
    },
    "meridian-tote": {
        "name": "Meridian Canvas Tote",
        "price_paise": 799_00,
        "emoji": "bag",
        "description": "Heavy cotton tote with inner pocket.",
    },
}


async def _store(session: SessionDep) -> tuple[PspUser, str]:
    merchant = await session.scalar(select(PspUser).where(PspUser.mobile == STORE_MOBILE))
    key_id = None
    if merchant is not None:
        key_id = await session.scalar(
            select(MerchantKey.key_id)
            .where(MerchantKey.merchant_user_id == merchant.id, MerchantKey.status == "active")
            .order_by(MerchantKey.created_at)
        )
    if merchant is None or key_id is None:
        raise NotFound("Demo Store is not set up (run the seed)")
    return merchant, key_id


@router.get("/products")
async def products() -> list[dict[str, Any]]:
    return [{"id": k, **v} for k, v in PRODUCTS.items()]


@router.post("/orders", status_code=201)
async def create_order(body: S.StoreOrderCreate, session: SessionDep) -> dict[str, Any]:
    product = PRODUCTS.get(body.product_id)
    if product is None:
        raise NotFound("Product not found")
    _, key_id = await _store(session)
    # The store's server authenticates with its own key pair, as any merchant would.
    merchant, key = await gw.authenticate_key(session, key_id, gw.derive_secret(key_id))
    order, _ = await gw.create_order(
        session,
        merchant,
        amount_paise=int(product["price_paise"]),  # type: ignore[call-overload]
        receipt=f"store-{body.product_id}"[:40],
        notes={"product": product["name"]},
        key_id=key.key_id,
    )
    so = DemoStoreOrder(
        product_id=body.product_id,
        product_name=str(product["name"]),
        amount_paise=order.amount_paise,
        gateway_order_id=order.public_id,
    )
    session.add(so)
    await session.commit()
    return {
        "store_order_id": str(so.id),
        "order_id": order.public_id,
        "key_id": key.key_id,
        "amount": order.amount_paise,
        "checkout_url": f"/checkout/{order.public_id}?key_id={key.key_id}",
    }


async def _mark_paid(
    session: SessionDep, order_id: str, payment_id: str, via: str
) -> DemoStoreOrder:
    so = await session.scalar(
        select(DemoStoreOrder).where(DemoStoreOrder.gateway_order_id == order_id).with_for_update()
    )
    if so is None:
        raise NotFound("Store order not found")
    if so.status != "paid":
        so.status, so.gateway_payment_id, so.paid_via = "paid", payment_id, via
    await session.commit()
    return so


def _order_json(so: DemoStoreOrder) -> dict[str, Any]:
    return {
        "id": str(so.id),
        "product": so.product_name,
        "amount": so.amount_paise,
        "status": so.status,
        "order_id": so.gateway_order_id,
        "payment_id": so.gateway_payment_id,
        "paid_via": so.paid_via,
        "created_at": so.created_at.isoformat(),
    }


@router.post("/verify", summary="Merchant-side signature verification after checkout")
async def verify(body: S.StoreVerify, session: SessionDep) -> dict[str, Any]:
    _, key_id = await _store(session)
    order = await gw.get_order(session, body.order_id)
    secret = gw.derive_secret(order.key_id or key_id)
    if not gw.verify_payment_signature(
        order.key_id or key_id, secret, body.order_id, body.payment_id, body.signature
    ):
        raise AppError("Signature verification failed")
    return _order_json(await _mark_paid(session, body.order_id, body.payment_id, "verify"))


@router.post("/webhook", summary="Webhook receiver (verifies X-PayNova-Signature)")
async def webhook(request: Request, session: SessionDep) -> dict[str, str]:
    merchant, _ = await _store(session)
    raw = await request.body()
    sig = request.headers.get("x-paynova-signature", "")
    endpoints = (
        (
            await session.execute(
                select(WebhookEndpoint).where(WebhookEndpoint.merchant_user_id == merchant.id)
            )
        )
        .scalars()
        .all()
    )
    if not any(gw.constant_time_eq(gw.sign_webhook(ep.secret, raw), sig) for ep in endpoints):
        raise Unauthorized("Invalid webhook signature")
    event = await request.json()
    if event.get("event") == "payment.captured":
        payment = event["payload"]["payment"]
        await _mark_paid(session, payment["order_id"], payment["id"], "webhook")
    return {"status": "ok"}


@router.get("/orders/{order_id}")
async def get_order(order_id: str, session: SessionDep) -> dict[str, Any]:
    so = await session.scalar(
        select(DemoStoreOrder).where(DemoStoreOrder.gateway_order_id == order_id)
    )
    if so is None:
        raise NotFound("Store order not found")
    return _order_json(so)
