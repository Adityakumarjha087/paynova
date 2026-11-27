"""Optional Razorpay adapter (GATEWAY_PROVIDER=razorpay) for wallet top-ups.

Switching test -> live is env-only (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET). Signatures follow
Razorpay's documented scheme: payment = HMAC_SHA256(key_secret, "order_id|payment_id"),
webhook = HMAC_SHA256(webhook_secret, raw_body). Tests run against mocked HTTP only.
"""

from __future__ import annotations

from typing import Any

import httpx

from app.config import get_settings
from app.errors import ServiceUnavailable, UpstreamError
from app.security import constant_time_eq, hmac_sha256_hex


class RazorpayClient:
    def __init__(self, key_id: str, key_secret: str, base_url: str) -> None:
        self.key_id = key_id
        self._secret = key_secret
        self._base = base_url.rstrip("/")

    @classmethod
    def from_settings(cls) -> RazorpayClient:
        s = get_settings()
        if not s.razorpay_enabled:
            raise ServiceUnavailable("Razorpay is not configured")
        assert s.razorpay_key_id and s.razorpay_key_secret
        return cls(s.razorpay_key_id, s.razorpay_key_secret, s.razorpay_base_url)

    async def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        try:
            async with httpx.AsyncClient(timeout=10, auth=(self.key_id, self._secret)) as client:
                r = await client.post(f"{self._base}{path}", json=body)
        except httpx.HTTPError as e:
            raise UpstreamError("Payment gateway is unreachable") from e
        if r.status_code >= 400:
            try:
                desc = r.json().get("error", {}).get("description", r.text)
            except ValueError:
                desc = r.text
            raise UpstreamError(f"Gateway error: {desc}"[:200])
        data: dict[str, Any] = r.json()
        return data

    async def create_order(
        self, amount_paise: int, receipt: str, notes: dict[str, str]
    ) -> dict[str, Any]:
        return await self._post(
            "/orders",
            {"amount": amount_paise, "currency": "INR", "receipt": receipt, "notes": notes},
        )

    async def refund(self, payment_id: str, amount_paise: int) -> dict[str, Any]:
        return await self._post(f"/payments/{payment_id}/refund", {"amount": amount_paise})

    def verify_payment_signature(self, order_id: str, payment_id: str, signature: str) -> bool:
        expected = hmac_sha256_hex(self._secret, f"{order_id}|{payment_id}")
        return constant_time_eq(expected, signature)


def verify_webhook_signature(body: bytes, signature: str) -> bool:
    secret = get_settings().razorpay_webhook_secret
    if not secret:
        return False
    return constant_time_eq(hmac_sha256_hex(secret, body), signature)
