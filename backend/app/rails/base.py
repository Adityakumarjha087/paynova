"""Pluggable money-movement interfaces.

The switch orchestrates a payment as a saga of legs; *how* each leg moves money is delegated
to a PaymentRail. The default SimulatedRail posts to the internal double-entry ledger. A real
integration (sponsor-bank API, another network) would implement the same three methods and be
selected with RAIL_PROVIDER, without touching the switch, limits or idempotency logic.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Protocol

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Transaction

Guard = Callable[[], Awaitable[None]]


class PaymentRail(Protocol):
    name: str

    async def debit_leg(
        self, session: AsyncSession, txn: Transaction, guard: Guard | None = None
    ) -> None:
        """Debit the payer account (raise PaymentError on rejection). ``guard`` runs after the
        payer account is locked and before money moves (limit checks)."""

    async def credit_leg(self, session: AsyncSession, txn: Transaction) -> None:
        """Credit the payee account (raise PaymentError on rejection -> switch reverses)."""

    async def reverse_debit(self, session: AsyncSession, txn: Transaction) -> None:
        """Return a previously debited amount to the payer."""


@dataclass(frozen=True)
class VerifiedName:
    name: str
    verified: bool = True


class VerificationProvider(Protocol):
    """Payee-name lookups (VPA and bank account) used before money moves."""

    async def verify_vpa(self, session: AsyncSession, vpa: str) -> VerifiedName | None: ...

    async def verify_account(
        self, session: AsyncSession, account_number: str, ifsc: str
    ) -> VerifiedName | None: ...
