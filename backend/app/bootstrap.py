"""Idempotent platform bootstrap: the internal PayNova bank (wallets + clearing accounts) and
the internal merchant that owns wallet top-up orders. Safe to run on every start."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.bank.service import (
    CARD_CLEARING,
    INTERNAL_BANK,
    RAZORPAY_CLEARING,
    SANDBOX_PAYER,
    SETTLEMENT,
    create_system_accounts,
    generate_account_number,
)
from app.models import Account, AccountType, Bank, MerchantKey, PspUser, Vpa

WALLET_MERCHANT_MOBILE = "6000000001"
WALLET_MERCHANT_HANDLE = "wallet@paynova"
SYSTEM_CODES = [SETTLEMENT, CARD_CLEARING, SANDBOX_PAYER, RAZORPAY_CLEARING]


async def ensure_platform(session: AsyncSession) -> None:
    bank = await session.scalar(select(Bank).where(Bank.code == INTERNAL_BANK))
    if bank is None:
        bank = Bank(
            code=INTERNAL_BANK,
            name="PayNova Payments (simulated)",
            short_name="PayNova",
            ifsc_prefix="PNVA",
            theme="paynova",
            tagline="Wallets and gateway clearing",
            is_internal=True,
        )
        session.add(bank)
        await session.flush()
        await create_system_accounts(session, bank, SYSTEM_CODES)
    merchant = await session.scalar(select(PspUser).where(PspUser.mobile == WALLET_MERCHANT_MOBILE))
    if merchant is None:
        merchant = PspUser(
            mobile=WALLET_MERCHANT_MOBILE,
            full_name="PayNova Balance",
            is_merchant=True,
            merchant_category="wallet",
        )
        session.add(merchant)
        await session.flush()
        session.add(Vpa(handle=WALLET_MERCHANT_HANDLE, user_id=merchant.id, is_primary=True))
        # Holding account so the merchant has a settlement account (top-ups credit wallets).
        session.add(
            Account(
                bank_id=bank.id,
                wallet_user_id=merchant.id,
                account_number=await generate_account_number(session, bank),
                ifsc="PNVA0000001",
                account_type=AccountType.wallet,
                label="PayNova Balance merchant",
            )
        )
        session.add(MerchantKey(merchant_user_id=merchant.id, key_id="pn_test_paynovawallet01"))
    await session.commit()


async def wallet_merchant(session: AsyncSession) -> tuple[PspUser, str]:
    merchant = await session.scalar(select(PspUser).where(PspUser.mobile == WALLET_MERCHANT_MOBILE))
    if merchant is None:
        await ensure_platform(session)
        merchant = await session.scalar(
            select(PspUser).where(PspUser.mobile == WALLET_MERCHANT_MOBILE)
        )
    assert merchant is not None
    key = await session.scalar(
        select(MerchantKey.key_id).where(
            MerchantKey.merchant_user_id == merchant.id, MerchantKey.status == "active"
        )
    )
    assert key is not None
    return merchant, key
