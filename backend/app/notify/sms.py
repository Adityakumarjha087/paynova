"""Pluggable SMS delivery.

Every message is written to the ``sms_messages`` table. With ``SMS_PROVIDER=demo`` (default)
that table *is* the delivery channel: the app reads it back as an SMS inbox and nothing leaves
the process. With ``SMS_PROVIDER=twilio`` and all three ``TWILIO_*`` values set, messages are
also sent through the Twilio REST API and the stored copy records ``sent`` / ``failed``.

Rules every caller can rely on:
- ``send`` never raises and is only called after the business transaction has committed; it
  uses its own DB session, so an SMS problem can never roll back or fail a payment or login.
- Network providers run off the request path in background tasks (strong references are kept
  until they finish); ``drain()`` awaits them (tests, shutdown).
- Logs never contain OTP codes, message bodies, full mobile numbers or provider credentials.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any, Protocol

import httpx
from sqlalchemy import select

from app.config import get_settings
from app.db import get_sessionmaker
from app.events import get_broker
from app.logs import get_logger
from app.models import PspUser, SmsMessage

log = get_logger(__name__)

SENDER_PSP = "PAYNVA"  # PayNova app
SENDER_GATEWAY = "PNCHKT"  # PayNova Checkout
KINDS = frozenset({"otp", "debit", "credit", "reversal", "refund", "collect", "gateway"})


def bank_sender(bank_code: str) -> str:
    return f"{bank_code.upper()}-ALERT"


def mask_mobile(mobile: str) -> str:
    if len(mobile) < 6:
        return "x" * len(mobile)
    return mobile[:2] + "x" * (len(mobile) - 4) + mobile[-2:]


@dataclass(frozen=True)
class Sms:
    to_mobile: str  # 10-digit national number
    sender: str
    body: str
    kind: str


@dataclass(frozen=True)
class DeliveryResult:
    status: str  # delivered / sent / failed
    provider_ref: str | None = None
    error: str | None = None


class SmsProvider(Protocol):
    name: str
    #: True when ``deliver`` does network I/O and must run off the request path.
    background: bool

    async def deliver(self, msg: Sms) -> DeliveryResult: ...


class DemoSmsProvider:
    """No external calls: the stored row is the message (status ``delivered``)."""

    name = "demo"
    background = False

    async def deliver(self, msg: Sms) -> DeliveryResult:
        return DeliveryResult("delivered")


class TwilioSmsProvider:
    """Twilio Programmable Messaging over plain HTTPS (form POST, HTTP Basic sid:token)."""

    name = "twilio"
    background = True

    def __init__(
        self,
        account_sid: str,
        auth_token: str,
        from_number: str,
        *,
        country_code: str = "+91",
        base_url: str = "https://api.twilio.com/2010-04-01",
        timeout: float = 5.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._sid = account_sid
        self._token = auth_token
        self._from = from_number
        self._cc = country_code
        self._url = f"{base_url.rstrip('/')}/Accounts/{account_sid}/Messages.json"
        self._timeout = timeout
        self._transport = transport

    def __repr__(self) -> str:  # never show the token
        return "TwilioSmsProvider()"

    async def deliver(self, msg: Sms) -> DeliveryResult:
        data = {"To": f"{self._cc}{msg.to_mobile}", "From": self._from, "Body": msg.body}
        try:
            async with httpx.AsyncClient(timeout=self._timeout, transport=self._transport) as c:
                r = await c.post(self._url, data=data, auth=(self._sid, self._token))
        except httpx.HTTPError as e:
            return DeliveryResult("failed", error=f"network: {type(e).__name__}")
        try:
            payload: dict[str, Any] = r.json()
        except ValueError:
            payload = {}
        if r.status_code >= 400:
            err = f"HTTP {r.status_code}"
            if payload.get("code"):
                err += f" (Twilio error {payload['code']})"
            if payload.get("message"):
                err += f": {payload['message']}"
            return DeliveryResult("failed", error=err[:300])
        ref = payload.get("sid")
        return DeliveryResult("sent", provider_ref=str(ref)[:64] if ref else None)


_override: SmsProvider | None = None
_warned_unconfigured = False


def set_provider(provider: SmsProvider | None) -> None:
    """Force a provider (tests / embedding); ``None`` returns to env-based selection."""
    global _override
    _override = provider


def get_provider() -> SmsProvider:
    global _warned_unconfigured
    if _override is not None:
        return _override
    s = get_settings()
    if s.sms_provider == "twilio":
        if s.twilio_configured:
            assert s.twilio_account_sid and s.twilio_auth_token and s.twilio_from_number
            return TwilioSmsProvider(
                s.twilio_account_sid,
                s.twilio_auth_token,
                s.twilio_from_number,
                country_code=s.sms_country_code,
                base_url=s.twilio_base_url,
                timeout=s.sms_timeout_seconds,
            )
        if not _warned_unconfigured:
            _warned_unconfigured = True
            log.warning("sms_twilio_not_configured_using_demo")
    return DemoSmsProvider()


def sms_json(m: SmsMessage) -> dict[str, Any]:
    return {
        "id": str(m.id),
        "sender": m.sender,
        "body": m.body,
        "kind": m.kind,
        "status": m.status,
        "created_at": m.created_at.isoformat(),
    }


_pending: set[asyncio.Task[None]] = set()


async def send(*messages: Sms) -> None:
    """Deliver and store messages. Never raises; call only after the business commit."""
    for msg in messages:
        try:
            provider = get_provider()
            if provider.background:
                task = asyncio.get_running_loop().create_task(_deliver_and_store(provider, msg))
                _pending.add(task)
                task.add_done_callback(_pending.discard)
            else:
                await _deliver_and_store(provider, msg)
        except Exception as e:  # pragma: no cover - defensive, _deliver_and_store catches
            log.warning("sms_dispatch_failed", kind=msg.kind, error=type(e).__name__)


async def drain(max_wait: float = 10.0) -> None:
    """Wait for background deliveries to finish (tests and graceful shutdown)."""
    while _pending:
        done, _ = await asyncio.wait(list(_pending), timeout=max_wait)
        if not done:
            break


async def _deliver_and_store(provider: SmsProvider, msg: Sms) -> None:
    s = get_settings()
    to = mask_mobile(msg.to_mobile)
    try:
        result = await asyncio.wait_for(provider.deliver(msg), timeout=s.sms_timeout_seconds + 1)
    except Exception as e:
        result = DeliveryResult("failed", error=f"provider: {type(e).__name__}")
    try:
        async with get_sessionmaker()() as session:
            row = SmsMessage(
                to_mobile=msg.to_mobile,
                sender=msg.sender,
                body=msg.body,
                kind=msg.kind,
                status=result.status,
                provider=provider.name,
                provider_ref=result.provider_ref,
                error=result.error[:300] if result.error else None,
            )
            session.add(row)
            user_id = await session.scalar(
                select(PspUser.id).where(PspUser.mobile == msg.to_mobile)
            )
            await session.commit()
    except Exception as e:
        log.warning(
            "sms_store_failed", kind=msg.kind, to=to, provider=provider.name, error=type(e).__name__
        )
        return
    log.info(
        "sms",
        kind=msg.kind,
        to=to,
        sender=msg.sender,
        provider=provider.name,
        status=result.status,
    )
    if user_id is not None:
        try:
            await get_broker().publish(user_id, {"type": "sms", **sms_json(row)})
        except Exception as e:  # pragma: no cover - the memory broker does not raise
            log.warning("sms_publish_failed", kind=msg.kind, error=type(e).__name__)
