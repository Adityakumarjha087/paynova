"""Provider registry, selected purely by environment variables."""

from __future__ import annotations

from app.config import get_settings
from app.rails.base import PaymentRail, VerificationProvider
from app.rails.simulated import SimulatedRail, SimulatedVerification


def get_rail() -> PaymentRail:
    provider = get_settings().rail_provider
    if provider == "simulated":
        return SimulatedRail()
    raise ValueError(f"unknown rail provider {provider}")  # pragma: no cover


def get_verifier() -> VerificationProvider:
    provider = get_settings().verification_provider
    if provider == "simulated":
        return SimulatedVerification()
    raise ValueError(f"unknown verification provider {provider}")  # pragma: no cover
