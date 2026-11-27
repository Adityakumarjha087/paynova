"""What gets texted, to whom and from which sender. Wording is PayNova's own; the banks are
fictional and the helpline is a placeholder.

Every public coroutine here is safe to call after a commit: it opens its own session, never
raises and only logs failures (without message bodies or full mobile numbers).
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_sessionmaker
from app.logs import get_logger
from app.models import (
    Account,
    AccountType,
    BankCustomer,
    CollectRequest,
    GatewayOrder,
    GatewayPayment,
    GatewayRefund,
    PspUser,
    Transaction,
    TxnStatus,
    TxnType,
    utcnow,
)
from app.notify import sms
from app.notify.sms import SENDER_GATEWAY, SENDER_PSP, Sms, bank_sender

log = get_logger(__name__)
IST = ZoneInfo("Asia/Kolkata")
HELPLINE = "1800-000-0000"
CUSTOMER_ACCOUNTS = (AccountType.savings, AccountType.current)


# ---------------------------------------------------------------- formatting


def inr(paise: int) -> str:
    """Rs 1,23,456.00 (Indian digit grouping)."""
    rupees, p = divmod(abs(int(paise)), 100)
    digits = str(rupees)
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        groups: list[str] = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        digits = ",".join([*groups, tail])
    return f"Rs {digits}.{p:02d}"


def ist_date(dt: datetime | None = None) -> str:
    """27-Nov-26 in Asia/Kolkata."""
    return (dt or utcnow()).astimezone(IST).strftime("%d-%b-%y")


def masked_account(number: str) -> str:
    return "XX" + number[-4:]


def _ttl_minutes() -> int:
    return max(1, get_settings().otp_ttl_seconds // 60)


# ---------------------------------------------------------------- templates


def psp_login_otp_text(code: str) -> str:
    return (
        f"{code} is your PayNova sign-in code. Valid for {_ttl_minutes()} minutes. "
        "PayNova will never call you to ask for it."
    )


def bank_login_otp_text(bank_name: str, code: str) -> str:
    return (
        f"{code} is your {bank_name} net-banking login OTP. Valid for {_ttl_minutes()} minutes. "
        f"Never share it, not even with bank staff. -{bank_name} (demo)"
    )


def pin_otp_text(bank_name: str, account_number: str, code: str) -> str:
    return (
        f"{code} is the OTP to set the UPI PIN for {bank_name} A/c "
        f"{masked_account(account_number)} on PayNova. Valid for {_ttl_minutes()} minutes. "
        f"Did not ask for it? Call {HELPLINE} ({bank_name}, demo)."
    )


def card_otp_text(code: str, amount_paise: int, merchant: str, card_last4: str | None) -> str:
    card = f" with card XX{card_last4}" if card_last4 else ""
    return (
        f"{code} is the OTP for your {inr(amount_paise)} payment to {merchant}{card} on "
        "PayNova Checkout. Do not share it with anyone. -PayNova Checkout"
    )


def collect_text(requester: str, amount_paise: int) -> str:
    return (
        f"{requester} has requested {inr(amount_paise)} on PayNova. Open the app to approve or "
        "decline. Ignore if you don't know them."
    )


def _ref(txn: Transaction) -> str:
    if txn.channel == "upi":
        label = "UPI Ref"
    elif txn.txn_type in (TxnType.neft, TxnType.imps):
        label = f"{txn.txn_type.value} Ref"
    else:
        label = "Ref"
    return f"{label} {txn.utr}"


def debit_text(bank_name: str, acct_no: str, txn: Transaction) -> str:
    to = txn.payee_vpa or txn.payee_name or "payee"
    return (
        f"{bank_name}: A/c {masked_account(acct_no)} debited {inr(txn.amount_paise)} on "
        f"{ist_date(txn.created_at)} to {to}. {_ref(txn)}. "
        f"Not you? Call {HELPLINE} ({bank_name}, demo)."
    )


def credit_text(bank_name: str, acct_no: str, txn: Transaction) -> str:
    frm = txn.payer_vpa or txn.payer_name or "sender"
    return (
        f"{bank_name}: A/c {masked_account(acct_no)} credited {inr(txn.amount_paise)} on "
        f"{ist_date(txn.completed_at or txn.created_at)} from {frm}. {_ref(txn)}. "
        f"-{bank_name} (demo)"
    )


def refund_credit_text(bank_name: str, acct_no: str, txn: Transaction) -> str:
    frm = txn.payer_name or txn.payer_vpa or "the merchant"
    return (
        f"{bank_name}: Refund of {inr(txn.amount_paise)} from {frm} credited to A/c "
        f"{masked_account(acct_no)} on {ist_date(txn.completed_at or txn.created_at)}. "
        f"{_ref(txn)}. -{bank_name} (demo)"
    )


def reversal_text(bank_name: str, acct_no: str, txn: Transaction) -> str:
    to = txn.payee_vpa or txn.payee_name or "the payee"
    return (
        f"{bank_name}: {inr(txn.amount_paise)} reversed to A/c {masked_account(acct_no)} on "
        f"{ist_date(txn.completed_at or txn.created_at)}. Your payment to {to} could not "
        f"complete, so the amount is back in your account. {_ref(txn)}. -{bank_name} (demo)"
    )


def gateway_paid_text(amount_paise: int, merchant: str, payment_id: str) -> str:
    return (
        f"Paid {inr(amount_paise)} to {merchant} via PayNova Checkout, Payment ID {payment_id}. "
        "-PayNova Checkout"
    )


def gateway_refund_text(amount_paise: int, merchant: str, payment_id: str, refund_id: str) -> str:
    return (
        f"{merchant} has refunded {inr(amount_paise)} for Payment ID {payment_id} "
        f"(Refund ID {refund_id}). It reaches your account shortly. -PayNova Checkout"
    )


# ---------------------------------------------------------------- builders


async def _customer_account(session: AsyncSession, account_id: uuid.UUID | None) -> Account | None:
    """Only real customer accounts get bank alerts (not wallets or system accounts)."""
    if account_id is None:
        return None
    acct = await session.get(Account, account_id)
    if acct is None or acct.customer is None or acct.account_type not in CUSTOMER_ACCOUNTS:
        return None
    return acct


async def transaction_alerts(session: AsyncSession, txn: Transaction) -> list[Sms]:
    """Bank SMS for a finished switch transaction: payer debit (+ reversal), payee credit."""
    out: list[Sms] = []
    if txn.status not in (TxnStatus.success, TxnStatus.reversed):
        return out
    payer = await _customer_account(session, txn.payer_account_id)
    if payer is not None and payer.customer is not None:
        name, sender = payer.bank.name, bank_sender(payer.bank.code)
        to = payer.customer.mobile
        out.append(Sms(to, sender, debit_text(name, payer.account_number, txn), "debit"))
        if txn.status == TxnStatus.reversed:
            out.append(Sms(to, sender, reversal_text(name, payer.account_number, txn), "reversal"))
    if txn.status == TxnStatus.success:
        payee = await _customer_account(session, txn.payee_account_id)
        if payee is not None and payee.customer is not None:
            name, sender = payee.bank.name, bank_sender(payee.bank.code)
            if txn.txn_type == TxnType.refund:
                body, kind = refund_credit_text(name, payee.account_number, txn), "refund"
            else:
                body, kind = credit_text(name, payee.account_number, txn), "credit"
            out.append(Sms(payee.customer.mobile, sender, body, kind))
    return out


async def _user_mobile(session: AsyncSession, user_id: uuid.UUID | None) -> str | None:
    if user_id is None:
        return None
    user = await session.get(PspUser, user_id)
    return user.mobile if user is not None else None


async def gateway_payer_mobile(
    session: AsyncSession, p: GatewayPayment, txn: Transaction | None
) -> str | None:
    """Best known mobile of a checkout payer: PayNova app user, contact entered at checkout,
    the order's user (wallet top-ups), or the bank customer who approved a netbanking payment."""
    if txn is not None:
        mobile = await _user_mobile(session, txn.payer_user_id)
        if mobile:
            return mobile
    if p.contact_mobile:
        return p.contact_mobile
    order = await session.get(GatewayOrder, p.order_id)
    if order is not None:
        mobile = await _user_mobile(session, order.user_id)
        if mobile:
            return mobile
    if txn is not None:
        acct = await _customer_account(session, txn.payer_account_id)
        if acct is not None and acct.customer is not None:
            return acct.customer.mobile
    return None


async def _merchant_name(session: AsyncSession, p: GatewayPayment) -> str:
    order = await session.get(GatewayOrder, p.order_id)
    if order is not None and order.purpose == "topup":
        return "PayNova Balance"
    merchant = await session.get(PspUser, p.merchant_user_id)
    return (merchant.full_name if merchant else None) or "the merchant"


# ---------------------------------------------------------------- safe entry points


async def _safely(what: str, build: Awaitable[list[Sms]]) -> None:
    """Await a builder returning messages, then send them; swallow and log errors."""
    try:
        msgs = await build
    except Exception as e:
        log.warning("sms_build_failed", what=what, error=type(e).__name__)
        return
    await sms.send(*msgs)


async def notify_transaction(txn: Transaction) -> None:
    async def build() -> list[Sms]:
        async with get_sessionmaker()() as session:
            return await transaction_alerts(session, txn)

    await _safely("transaction", build())


async def notify_otp(to_mobile: str | None, sender: str, body: str) -> None:
    if to_mobile:
        await sms.send(Sms(to_mobile, sender, body, "otp"))


async def notify_psp_login_otp(mobile: str, code: str) -> None:
    await notify_otp(mobile, SENDER_PSP, psp_login_otp_text(code))


async def notify_bank_login_otp(customer_id: uuid.UUID, code: str) -> None:
    async def build() -> list[Sms]:
        async with get_sessionmaker()() as session:
            c = await session.get(BankCustomer, customer_id)
            if c is None:
                return []
            return [
                Sms(
                    c.mobile,
                    bank_sender(c.bank.code),
                    bank_login_otp_text(c.bank.name, code),
                    "otp",
                )
            ]

    await _safely("bank_otp", build())


async def notify_pin_otp(mobile: str, account_id: uuid.UUID, code: str) -> None:
    async def build() -> list[Sms]:
        async with get_sessionmaker()() as session:
            acct = await session.get(Account, account_id)
            if acct is None:
                return []
            body = pin_otp_text(acct.bank.name, acct.account_number, code)
            return [Sms(mobile, bank_sender(acct.bank.code), body, "otp")]

    await _safely("pin_otp", build())


async def notify_collects(collect_ids: list[uuid.UUID]) -> None:
    async def build() -> list[Sms]:
        out: list[Sms] = []
        async with get_sessionmaker()() as session:
            for cid in collect_ids:
                cr = await session.get(CollectRequest, cid)
                if cr is None:
                    continue
                mobile = await _user_mobile(session, cr.payer_user_id)
                if mobile:
                    body = collect_text(cr.requester_vpa, cr.amount_paise)
                    out.append(Sms(mobile, SENDER_PSP, body, "collect"))
        return out

    await _safely("collect", build())


async def notify_card_otp(payment_id: uuid.UUID, code: str) -> None:
    async def build() -> list[Sms]:
        async with get_sessionmaker()() as session:
            p = await session.get(GatewayPayment, payment_id)
            if p is None:
                return []
            mobile = await gateway_payer_mobile(session, p, None)
            if not mobile:
                log.info("sms_skipped_no_mobile", what="card_otp")
                return []
            merchant = await _merchant_name(session, p)
            body = card_otp_text(code, p.amount_paise, merchant, p.card_last4)
            return [Sms(mobile, SENDER_GATEWAY, body, "otp")]

    await _safely("card_otp", build())


async def notify_gateway_captured(payment_id: uuid.UUID) -> None:
    async def build() -> list[Sms]:
        async with get_sessionmaker()() as session:
            p = await session.get(GatewayPayment, payment_id)
            if p is None or p.status != "captured":
                return []
            txn = await session.get(Transaction, p.txn_id) if p.txn_id else None
            mobile = await gateway_payer_mobile(session, p, txn)
            if not mobile:
                return []
            merchant = await _merchant_name(session, p)
            body = gateway_paid_text(p.amount_paise, merchant, p.public_id)
            return [Sms(mobile, SENDER_GATEWAY, body, "gateway")]

    await _safely("gateway_captured", build())


async def notify_gateway_refund(refund_id: uuid.UUID) -> None:
    async def build() -> list[Sms]:
        async with get_sessionmaker()() as session:
            rf = await session.get(GatewayRefund, refund_id)
            if rf is None or rf.status != "processed":
                return []
            p = await session.get(GatewayPayment, rf.payment_id)
            if p is None:
                return []
            txn = await session.get(Transaction, p.txn_id) if p.txn_id else None
            mobile = await gateway_payer_mobile(session, p, txn)
            if not mobile:
                return []
            merchant = await _merchant_name(session, p)
            body = gateway_refund_text(rf.amount_paise, merchant, p.public_id, rf.public_id)
            return [Sms(mobile, SENDER_GATEWAY, body, "refund")]

    await _safely("gateway_refund", build())
