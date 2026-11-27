"""Default providers: money moves on the internal ledger through per-bank settlement accounts.

Debit leg:  payer account  -> payer bank SETTLEMENT
Credit leg: payee bank SETTLEMENT -> payee account
Reversal:   payer bank SETTLEMENT -> payer account
Net SETTLEMENT positions between banks are what a real network would settle in batches.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.bank.service import SETTLEMENT, find_account, system_account
from app.errors import PaymentError
from app.ledger.service import Leg, lock_accounts, post
from app.models import Account, AccountStatus, PspUser, Transaction, Vpa
from app.rails.base import Guard, VerifiedName


class SimulatedRail:
    name = "simulated"

    async def _settlement(self, session: AsyncSession, account_id: object) -> Account:
        acct = await session.get(Account, account_id)
        assert acct is not None
        return await system_account(session, acct.bank_id, SETTLEMENT)

    async def debit_leg(
        self, session: AsyncSession, txn: Transaction, guard: Guard | None = None
    ) -> None:
        assert txn.payer_account_id is not None
        settlement = await self._settlement(session, txn.payer_account_id)
        # Lock both rows in one sorted batch (deadlock-free), then run the switch's limit checks
        # while the payer row is held so concurrent payments cannot pass them together.
        await lock_accounts(session, [txn.payer_account_id, settlement.id])
        if guard is not None:
            await guard()
        await post(
            session,
            [Leg(txn.payer_account_id, -txn.amount_paise), Leg(settlement.id, txn.amount_paise)],
            kind="debit_leg",
            narration=_narration("To", txn.payee_name, txn),
            txn_id=txn.id,
        )

    async def credit_leg(self, session: AsyncSession, txn: Transaction) -> None:
        assert txn.payee_account_id is not None
        settlement = await self._settlement(session, txn.payee_account_id)
        payee = (await lock_accounts(session, [txn.payee_account_id, settlement.id]))[
            txn.payee_account_id
        ]
        if payee.status != AccountStatus.active:
            raise PaymentError("U12", "Payee account is not accepting credits")
        if txn.channel == "upi" and not payee.upi_enabled:
            raise PaymentError("U12", "UPI is disabled on the payee account")
        await post(
            session,
            [Leg(settlement.id, -txn.amount_paise), Leg(payee.id, txn.amount_paise)],
            kind="credit_leg",
            narration=_narration("From", txn.payer_name, txn),
            txn_id=txn.id,
        )

    async def reverse_debit(self, session: AsyncSession, txn: Transaction) -> None:
        assert txn.payer_account_id is not None
        settlement = await self._settlement(session, txn.payer_account_id)
        await post(
            session,
            [Leg(settlement.id, -txn.amount_paise), Leg(txn.payer_account_id, txn.amount_paise)],
            kind="reversal",
            narration=f"Reversal {txn.txn_type.value} UTR {txn.utr}",
            txn_id=txn.id,
            check_status=False,
        )


def _narration(direction: str, name: str | None, txn: Transaction) -> str:
    mode = "UPI" if txn.channel == "upi" else txn.txn_type.value
    ref = txn.payee_vpa if direction == "To" else txn.payer_vpa
    parts = [mode, direction, name or "-"]
    if ref:
        parts.append(ref)
    parts.append(f"UTR {txn.utr}")
    if txn.note:
        parts.append(txn.note)
    return " / ".join(parts)


class SimulatedVerification:
    name = "simulated"

    async def verify_vpa(self, session: AsyncSession, vpa: str) -> VerifiedName | None:
        row = (
            await session.execute(
                select(PspUser.full_name)
                .join(Vpa, Vpa.user_id == PspUser.id)
                .where(Vpa.handle == vpa.lower(), Vpa.status == "active")
            )
        ).first()
        if row is None or not row[0]:
            return None
        return VerifiedName(row[0])

    async def verify_account(
        self, session: AsyncSession, account_number: str, ifsc: str
    ) -> VerifiedName | None:
        acct = await find_account(session, account_number, ifsc)
        if acct is None or acct.customer is None:
            return None
        return VerifiedName(acct.customer.full_name)
