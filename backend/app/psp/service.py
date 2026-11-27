"""psp-app: the PayNova consumer app's domain logic (onboarding, UPI IDs, account linking,
UPI PIN, payee resolution, risk, payments, collect requests, AutoPay mandates, disputes)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import timedelta

from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit import audit
from app.bank.service import (
    INTERNAL_BANK,
    find_account,
    generate_account_number,
    get_bank,
)
from app.config import get_settings
from app.errors import AppError, Conflict, Forbidden, NotFound, PaymentError
from app.models import (
    Account,
    AccountStatus,
    AccountType,
    BankCustomer,
    BlockedPayee,
    CollectRequest,
    DebitCard,
    Dispute,
    LinkedAccount,
    Mandate,
    Notification,
    PspUser,
    Transaction,
    TxnStatus,
    TxnType,
    Vpa,
    utcnow,
)
from app.rails import get_verifier
from app.security import HANDLE_RE, VPA_RE, hash_secret, verify_secret
from app.switch import service as switch
from app.switch.service import Party, PaymentRequest, categorise

RESERVED_HANDLES = {"admin", "support", "paynova", "help", "root", "system", "bank", "upi"}


def vpa_for(handle: str) -> str:
    return f"{handle}@{get_settings().vpa_suffix}"


# ---------------------------------------------------------------- onboarding & identity


async def get_or_create_user(
    session: AsyncSession, mobile: str, device_id: str
) -> tuple[PspUser, bool]:
    user = await session.scalar(select(PspUser).where(PspUser.mobile == mobile))
    created = False
    now = utcnow()
    if user is None:
        user = PspUser(mobile=mobile, device_id=device_id, device_bound_at=now)
        session.add(user)
        await session.flush()
        session.add(Vpa(handle=vpa_for(mobile), user_id=user.id, is_primary=True, is_mobile=True))
        await ensure_wallet(session, user)
        created = True
        audit(session, "psp", user.id, "user.signup")
    elif user.device_id != device_id:
        # Device binding: a new device starts a cooling period with a lower limit.
        user.device_id = device_id
        user.device_bound_at = now
        audit(session, "psp", user.id, "device.rebound")
    return user, created


async def ensure_wallet(session: AsyncSession, user: PspUser) -> Account:
    wallet = await session.scalar(select(Account).where(Account.wallet_user_id == user.id))
    if wallet is not None:
        return wallet
    bank = await get_bank(session, INTERNAL_BANK)
    wallet = Account(
        bank_id=bank.id,
        wallet_user_id=user.id,
        account_number=await generate_account_number(session, bank),
        ifsc=f"{bank.ifsc_prefix}0000001",
        account_type=AccountType.wallet,
        label="PayNova Balance",
        upi_enabled=True,
    )
    session.add(wallet)
    await session.flush()
    return wallet


async def handle_available(session: AsyncSession, handle: str) -> tuple[bool, str | None]:
    handle = handle.lower().strip()
    if not HANDLE_RE.match(handle):
        return False, "Use 3-50 letters, digits, dot, dash or underscore"
    if handle in RESERVED_HANDLES or handle.isdigit():
        return False, "This UPI ID is reserved"
    taken = await session.scalar(select(Vpa.id).where(Vpa.handle == vpa_for(handle)))
    return (taken is None), (None if taken is None else "This UPI ID is already taken")


async def create_vpa(session: AsyncSession, user: PspUser, handle: str) -> Vpa:
    ok, reason = await handle_available(session, handle)
    if not ok:
        raise Conflict(reason or "UPI ID unavailable")
    count = await session.scalar(select(func.count()).where(Vpa.user_id == user.id))
    if (count or 0) >= 5:
        raise AppError("You can have at most 5 UPI IDs")
    vpa = Vpa(handle=vpa_for(handle.lower()), user_id=user.id)
    session.add(vpa)
    await session.flush()
    audit(session, "psp", user.id, "vpa.created", vpa.handle)
    return vpa


async def user_vpas(session: AsyncSession, user_id: uuid.UUID) -> list[Vpa]:
    return list(
        (await session.execute(select(Vpa).where(Vpa.user_id == user_id).order_by(Vpa.created_at)))
        .scalars()
        .all()
    )


async def primary_vpa(session: AsyncSession, user_id: uuid.UUID) -> Vpa:
    vpas = await user_vpas(session, user_id)
    active = [v for v in vpas if v.status == "active"]
    for v in active:
        if v.is_primary:
            return v
    if active:
        return active[0]
    raise NotFound("No active UPI ID")


# ---------------------------------------------------------------- account linking


async def linked_accounts(session: AsyncSession, user_id: uuid.UUID) -> list[LinkedAccount]:
    return list(
        (
            await session.execute(
                select(LinkedAccount)
                .where(LinkedAccount.user_id == user_id)
                .order_by(LinkedAccount.created_at)
            )
        )
        .unique()
        .scalars()
        .all()
    )


async def get_linked(session: AsyncSession, user: PspUser, linked_id: uuid.UUID) -> LinkedAccount:
    la = await session.get(LinkedAccount, linked_id)
    if la is None or la.user_id != user.id:
        raise NotFound("Linked account not found")
    return la


async def discover_accounts(session: AsyncSession, user: PspUser, bank_code: str) -> list[Account]:
    """Account discovery: the bank returns accounts registered to the user's mobile number."""
    bank = await get_bank(session, bank_code)
    rows = (
        (
            await session.execute(
                select(Account)
                .join(BankCustomer, BankCustomer.id == Account.customer_id)
                .where(
                    Account.bank_id == bank.id,
                    BankCustomer.mobile == user.mobile,
                    Account.status != AccountStatus.closed,
                )
                .order_by(Account.created_at)
            )
        )
        .unique()
        .scalars()
        .all()
    )
    return list(rows)


async def link_account(
    session: AsyncSession, user: PspUser, account_id: uuid.UUID
) -> LinkedAccount:
    acct = await session.get(Account, account_id)
    if acct is None or acct.customer is None or acct.customer.mobile != user.mobile:
        # Only accounts registered to this mobile number can be linked.
        raise NotFound("Account not found for your mobile number")
    if not acct.upi_enabled:
        raise PaymentError("XH")
    existing = await session.scalar(
        select(LinkedAccount).where(
            LinkedAccount.user_id == user.id, LinkedAccount.account_id == account_id
        )
    )
    if existing:
        return existing
    has_any = await session.scalar(select(LinkedAccount.id).where(LinkedAccount.user_id == user.id))
    la = LinkedAccount(
        user_id=user.id, account_id=account_id, is_primary=has_any is None, account=acct
    )
    session.add(la)
    await session.flush()
    audit(session, "psp", user.id, "account.linked", acct.bank.code)
    return la


async def set_primary(session: AsyncSession, user: PspUser, linked_id: uuid.UUID) -> None:
    la = await get_linked(session, user, linked_id)
    await session.execute(
        update(LinkedAccount).where(LinkedAccount.user_id == user.id).values(is_primary=False)
    )
    la.is_primary = True


async def unlink(session: AsyncSession, user: PspUser, linked_id: uuid.UUID) -> None:
    la = await get_linked(session, user, linked_id)
    was_primary = la.is_primary
    await session.execute(
        update(Vpa)
        .where(Vpa.user_id == user.id, Vpa.account_id == la.account_id)
        .values(account_id=None)
    )
    await session.execute(
        update(Mandate)
        .where(Mandate.linked_account_id == la.id, Mandate.status == "ACTIVE")
        .values(status="REVOKED")
    )
    await session.delete(la)
    await session.flush()
    if was_primary:
        rest = await linked_accounts(session, user.id)
        if rest:
            rest[0].is_primary = True
    audit(session, "psp", user.id, "account.unlinked")


async def primary_linked(session: AsyncSession, user_id: uuid.UUID) -> LinkedAccount | None:
    rows = await linked_accounts(session, user_id)
    for la in rows:
        if la.is_primary:
            return la
    return rows[0] if rows else None


# ---------------------------------------------------------------- UPI PIN


async def set_pin(
    session: AsyncSession,
    user: PspUser,
    la: LinkedAccount,
    card_last6: str,
    expiry: str,
    pin: str,
) -> None:
    """Set/reset the UPI PIN after validating debit-card details (OTP checked by the caller)."""
    card = await session.scalar(
        select(DebitCard).where(
            DebitCard.account_id == la.account_id,
            DebitCard.last6 == card_last6,
            DebitCard.expiry == expiry,
        )
    )
    if card is None or card.status != "active":
        raise AppError("Debit card details do not match an active card on this account")
    la.pin_hash = hash_secret(pin)
    la.pin_set_at = utcnow()
    la.pin_failed_attempts = 0
    la.pin_locked_until = None
    audit(session, "psp", user.id, "pin.set", str(la.id))


async def verify_pin(session: AsyncSession, la: LinkedAccount, pin: str) -> None:
    """Check the UPI PIN with lockout. Commits attempt counters; never logs the PIN."""
    s = get_settings()
    now = utcnow()
    if la.pin_hash is None:
        raise PaymentError("ZN")
    if la.pin_locked_until and la.pin_locked_until > now:
        raise PaymentError("Z6", details={"locked_until": la.pin_locked_until.isoformat()})
    if not verify_secret(pin, la.pin_hash):
        la.pin_failed_attempts += 1
        remaining = s.pin_max_attempts - la.pin_failed_attempts
        if remaining <= 0:
            la.pin_locked_until = now + timedelta(minutes=s.pin_lock_minutes)
            la.pin_failed_attempts = 0
            audit(session, "psp", la.user_id, "pin.locked", str(la.id))
            await session.commit()
            raise PaymentError("Z6", details={"locked_until": la.pin_locked_until.isoformat()})
        await session.commit()
        raise PaymentError("ZM", details={"attempts_remaining": remaining})
    if la.pin_failed_attempts:
        la.pin_failed_attempts = 0
        await session.commit()


async def change_pin(
    session: AsyncSession, user: PspUser, la: LinkedAccount, old_pin: str, new_pin: str
) -> None:
    await verify_pin(session, la, old_pin)
    la.pin_hash = hash_secret(new_pin)
    la.pin_set_at = utcnow()
    audit(session, "psp", user.id, "pin.changed", str(la.id))


# ---------------------------------------------------------------- payee resolution & risk


@dataclass
class ResolvedPayee:
    name: str
    account_id: uuid.UUID
    bank_code: str
    vpa: str | None = None
    user_id: uuid.UUID | None = None
    is_merchant: bool = False
    merchant_category: str | None = None
    vpa_created_at: object = None
    masked_account: str | None = None


@dataclass
class Risk:
    score: int
    level: str
    reasons: list[str] = field(default_factory=list)


async def resolve_vpa(session: AsyncSession, vpa: str) -> ResolvedPayee:
    vpa = vpa.lower().strip()
    if not VPA_RE.match(vpa):
        raise PaymentError("ZH", "Enter a valid UPI ID like name@paynova")
    row = await session.scalar(select(Vpa).where(Vpa.handle == vpa))
    if row is None or row.status != "active":
        raise PaymentError("ZH")
    owner = await session.get(PspUser, row.user_id)
    assert owner is not None
    verified = await get_verifier().verify_vpa(session, vpa)
    account_id = row.account_id
    if account_id is None:
        la = await primary_linked(session, owner.id)
        if la is None:
            raise PaymentError("ZH", "Payee has not linked a bank account yet")
        account_id = la.account_id
    acct = await session.get(Account, account_id)
    assert acct is not None
    return ResolvedPayee(
        name=(verified.name if verified else owner.full_name) or owner.mobile,
        account_id=acct.id,
        bank_code=acct.bank.code,
        vpa=vpa,
        user_id=owner.id,
        is_merchant=owner.is_merchant,
        merchant_category=owner.merchant_category,
        vpa_created_at=row.created_at,
    )


async def resolve_mobile(session: AsyncSession, mobile: str) -> ResolvedPayee:
    owner = await session.scalar(select(PspUser).where(PspUser.mobile == mobile))
    if owner is None:
        raise PaymentError("ZH", "No PayNova user with this mobile number")
    vpa = await primary_vpa(session, owner.id)
    return await resolve_vpa(session, vpa.handle)


async def resolve_account(session: AsyncSession, account_number: str, ifsc: str) -> ResolvedPayee:
    acct = await find_account(session, account_number, ifsc)
    verified = await get_verifier().verify_account(session, account_number, ifsc)
    if acct is None or verified is None:
        raise PaymentError("ZH", "No account found for this account number and IFSC")
    owner_id = await session.scalar(
        select(LinkedAccount.user_id).where(LinkedAccount.account_id == acct.id).limit(1)
    )
    return ResolvedPayee(
        name=verified.name,
        account_id=acct.id,
        bank_code=acct.bank.code,
        user_id=owner_id,
        masked_account="XXXX" + acct.account_number[-4:],
    )


async def assess_risk(
    session: AsyncSession, user: PspUser, payee: ResolvedPayee, amount_paise: int
) -> Risk:
    """Rule-based risk score (0-100) shown as a warning before paying."""
    score, reasons = 0, []
    paid_before = await session.scalar(
        select(Transaction.id)
        .where(
            Transaction.payer_user_id == user.id,
            Transaction.payee_account_id == payee.account_id,
            Transaction.status == TxnStatus.success,
        )
        .limit(1)
    )
    if paid_before is None:
        score += 20
        reasons.append("You have not paid this payee before")
    created = payee.vpa_created_at
    if created is not None and utcnow() - created < timedelta(days=7):  # type: ignore[operator]
        score += 20
        reasons.append("Payee UPI ID was created recently")
    if amount_paise >= 50_000_00:
        score += 30
        reasons.append("Large amount")
    elif amount_paise >= 10_000_00:
        score += 15
        reasons.append("Amount above Rs 10,000")
    disputes = await session.scalar(
        select(func.count())
        .select_from(Dispute)
        .join(Transaction, Transaction.id == Dispute.txn_id)
        .where(Transaction.payee_account_id == payee.account_id)
    )
    if disputes:
        score += min(40, 20 * int(disputes))
        reasons.append("Other users have reported payments to this payee")
    if not payee.is_merchant and payee.user_id:
        since = utcnow() - timedelta(hours=24)
        distinct_payers = await session.scalar(
            select(func.count(func.distinct(Transaction.payer_user_id))).where(
                Transaction.payee_user_id == payee.user_id, Transaction.created_at >= since
            )
        )
        if (distinct_payers or 0) >= 10:
            score += 15
            reasons.append("Payee is receiving from many people today")
    score = min(score, 100)
    level = "low" if score < 30 else "medium" if score < 60 else "high"
    return Risk(score, level, reasons)


async def is_blocked(session: AsyncSession, user_id: uuid.UUID, vpa: str | None) -> bool:
    if not vpa:
        return False
    return (
        await session.scalar(
            select(BlockedPayee.id).where(BlockedPayee.user_id == user_id, BlockedPayee.vpa == vpa)
        )
    ) is not None


# ---------------------------------------------------------------- payments


async def pay(
    session: AsyncSession,
    user: PspUser,
    *,
    linked_id: uuid.UUID,
    pin: str | None,
    payee: ResolvedPayee,
    amount_paise: int,
    note: str | None,
    idempotency_key: str | None,
    txn_type: TxnType = TxnType.pay,
    collect_id: uuid.UUID | None = None,
    mandate_id: uuid.UUID | None = None,
    skip_pin: bool = False,
    extra_hash: dict[str, str] | None = None,
) -> Transaction:
    la = await get_linked(session, user, linked_id)
    if not skip_pin:
        await verify_pin(session, la, pin or "")
    return await _pay_from_account(
        session,
        user,
        la.account_id,
        payee=payee,
        amount_paise=amount_paise,
        note=note,
        idempotency_key=idempotency_key,
        txn_type=txn_type,
        collect_id=collect_id,
        mandate_id=mandate_id,
        extra_hash=extra_hash,
    )


async def pay_from_wallet(
    session: AsyncSession,
    user: PspUser,
    *,
    payee: ResolvedPayee,
    amount_paise: int,
    note: str | None,
    idempotency_key: str | None,
) -> Transaction:
    """PayNova Balance: small PIN-less payments from the on-app wallet (like a UPI Lite)."""
    s = get_settings()
    if amount_paise > s.wallet_txn_limit_paise:
        raise PaymentError(
            "Z8", f"Wallet payments are limited to Rs {s.wallet_txn_limit_paise // 100}"
        )
    wallet = await ensure_wallet(session, user)
    await session.commit()
    return await _pay_from_account(
        session,
        user,
        wallet.id,
        payee=payee,
        amount_paise=amount_paise,
        note=note,
        idempotency_key=idempotency_key,
        txn_type=TxnType.pay,
    )


async def _pay_from_account(
    session: AsyncSession,
    user: PspUser,
    account_id: uuid.UUID,
    *,
    payee: ResolvedPayee,
    amount_paise: int,
    note: str | None,
    idempotency_key: str | None,
    txn_type: TxnType,
    collect_id: uuid.UUID | None = None,
    mandate_id: uuid.UUID | None = None,
    extra_hash: dict[str, str] | None = None,
) -> Transaction:
    if payee.account_id == account_id:
        raise AppError("Payer and payee accounts are the same")
    if await is_blocked(session, user.id, payee.vpa):
        raise PaymentError("B1")
    risk = await assess_risk(session, user, payee, amount_paise)
    if risk.score >= 80:
        raise PaymentError("U16", details={"reasons": risk.reasons})
    acct = await session.get(Account, account_id)
    assert acct is not None
    payer_vpa = await primary_vpa(session, user.id)
    req = PaymentRequest(
        payer=Party(
            acct.id, user.full_name or user.mobile, acct.bank.code, payer_vpa.handle, user.id
        ),
        payee=Party(payee.account_id, payee.name, payee.bank_code, payee.vpa, payee.user_id),
        amount_paise=amount_paise,
        txn_type=txn_type,
        channel="upi",
        note=note,
        category=categorise(note, payee.merchant_category),
        initiator_user_id=user.id,
        idempotency_scope=f"psp:{user.id}" if idempotency_key else None,
        idempotency_key=idempotency_key,
        collect_id=collect_id,
        mandate_id=mandate_id,
        risk_score=risk.score,
        extra_hash=extra_hash or {},
    )
    await session.commit()  # release the request's DB connection before the payment saga
    return await switch.execute(req)


async def transaction_for_user(
    session: AsyncSession, user: PspUser, txn_id: uuid.UUID
) -> Transaction:
    txn = await session.get(Transaction, txn_id)
    if txn is None or user.id not in (txn.payer_user_id, txn.payee_user_id):
        raise NotFound("Transaction not found")  # 404, not 403: ids cannot be probed
    return txn


def user_txn_filter(user_id: uuid.UUID):  # type: ignore[no-untyped-def]
    return or_(
        Transaction.payer_user_id == user_id,
        (Transaction.payee_user_id == user_id) & (Transaction.status == TxnStatus.success),
    )


# ---------------------------------------------------------------- collect requests


async def create_collect(
    session: AsyncSession,
    user: PspUser,
    payer_vpa: str,
    amount_paise: int,
    note: str | None,
    split_group: uuid.UUID | None = None,
    expiry_minutes: int | None = None,
    requester_vpa: str | None = None,
) -> CollectRequest:
    s = get_settings()
    payer = await resolve_vpa(session, payer_vpa)
    if payer.user_id == user.id:
        raise AppError("You cannot request money from yourself")
    if amount_paise > s.per_txn_limit_paise:
        raise PaymentError("Z8")
    assert payer.user_id is not None
    mine = requester_vpa or (await primary_vpa(session, user.id)).handle
    if await is_blocked(session, payer.user_id, mine):
        raise PaymentError("B1", "The payer does not accept requests from you")
    cr = CollectRequest(
        requester_user_id=user.id,
        requester_vpa=mine,
        requester_name=user.full_name or user.mobile,
        payer_user_id=payer.user_id,
        payer_vpa=payer.vpa or payer_vpa,
        payer_name=payer.name,
        amount_paise=amount_paise,
        note=note,
        split_group=split_group,
        expires_at=utcnow() + timedelta(minutes=expiry_minutes or s.collect_expiry_minutes),
    )
    session.add(cr)
    await session.flush()
    session.add(
        Notification(
            user_id=payer.user_id,
            kind="collect_request",
            title=f"{cr.requester_name} requested Rs {amount_paise / 100:,.2f}",
            body=note or "Approve with your UPI PIN or decline",
            link="/app/requests",
        )
    )
    return cr


async def get_collect_for_payer(
    session: AsyncSession, user: PspUser, collect_id: uuid.UUID
) -> CollectRequest:
    cr = await session.get(CollectRequest, collect_id, with_for_update=True)
    if cr is None or cr.payer_user_id != user.id:
        raise NotFound("Collect request not found")
    return cr


async def approve_collect(
    session: AsyncSession, user: PspUser, collect_id: uuid.UUID, linked_id: uuid.UUID, pin: str
) -> Transaction:
    cr = await get_collect_for_payer(session, user, collect_id)
    if cr.status == "APPROVED" and cr.txn_id:
        return await transaction_for_user(session, user, cr.txn_id)
    if cr.status != "PENDING":
        raise Conflict(f"Request is already {cr.status.lower()}")
    if cr.expires_at < utcnow():
        cr.status = "EXPIRED"
        await session.commit()
        raise PaymentError("U69")
    from app.gateway.service import gateway_payee_for_collect, pay_gateway_collect

    gateway_payment = await gateway_payee_for_collect(session, cr)
    if gateway_payment is not None:
        await session.commit()
        txn = await pay_gateway_collect(session, user, cr, linked_id, pin)
    else:
        payee = await resolve_vpa(session, cr.requester_vpa)
        await session.commit()  # release the row lock before the payment saga
        txn = await pay(
            session,
            user,
            linked_id=linked_id,
            pin=pin,
            payee=payee,
            amount_paise=cr.amount_paise,
            note=cr.note,
            idempotency_key=f"collect:{cr.id}",
            txn_type=TxnType.collect,
            collect_id=cr.id,
        )
    cr = await get_collect_for_payer(session, user, collect_id)
    if txn.status == TxnStatus.success:
        cr.status = "APPROVED"
        cr.txn_id = txn.id
        cr.resolved_at = utcnow()
    await session.commit()
    return txn


async def decline_collect(session: AsyncSession, user: PspUser, collect_id: uuid.UUID) -> None:
    cr = await get_collect_for_payer(session, user, collect_id)
    if cr.status != "PENDING":
        raise Conflict(f"Request is already {cr.status.lower()}")
    cr.status = "DECLINED"
    cr.resolved_at = utcnow()
    session.add(
        Notification(
            user_id=cr.requester_user_id,
            kind="collect_declined",
            title=f"{cr.payer_name} declined your request",
            body=f"Rs {cr.amount_paise / 100:,.2f} - {cr.note or ''}",
            link="/app/requests",
        )
    )
    await session.commit()
    from app.gateway.service import on_collect_declined

    await on_collect_declined(cr)


async def expire_collects(session: AsyncSession) -> int:
    result = await session.execute(
        update(CollectRequest)
        .where(CollectRequest.status == "PENDING", CollectRequest.expires_at < utcnow())
        .values(status="EXPIRED", resolved_at=utcnow())
        .returning(CollectRequest.id)
    )
    ids = list(result.scalars().all())
    await session.commit()
    return len(ids)


# ---------------------------------------------------------------- AutoPay mandates


FREQUENCIES = {
    "daily": timedelta(days=1),
    "weekly": timedelta(weeks=1),
    "monthly": timedelta(days=30),
}


async def create_mandate(
    session: AsyncSession,
    user: PspUser,
    linked_id: uuid.UUID,
    pin: str,
    payee_vpa: str,
    amount_paise: int,
    frequency: str,
    note: str | None,
    start_in_minutes: int = 0,
) -> Mandate:
    la = await get_linked(session, user, linked_id)
    await verify_pin(session, la, pin)
    payee = await resolve_vpa(session, payee_vpa)
    if payee.user_id == user.id:
        raise AppError("You cannot create AutoPay to yourself")
    if frequency not in FREQUENCIES:
        raise AppError("Frequency must be daily, weekly or monthly")
    if amount_paise > 15_000_00:
        raise PaymentError("Z8", "AutoPay mandates are limited to Rs 15,000 per debit")
    m = Mandate(
        user_id=user.id,
        linked_account_id=la.id,
        payee_vpa=payee.vpa or payee_vpa,
        payee_name=payee.name,
        amount_paise=amount_paise,
        frequency=frequency,
        note=note,
        next_run_at=utcnow() + timedelta(minutes=start_in_minutes),
    )
    session.add(m)
    await session.flush()
    audit(session, "psp", user.id, "mandate.created", str(m.id))
    return m


async def run_due_mandates(session: AsyncSession) -> int:
    """Execute due mandates. Each run is idempotent per (mandate, run number) so a crash or a
    second scheduler instance cannot double-debit."""
    due = (
        (
            await session.execute(
                select(Mandate)
                .where(Mandate.status == "ACTIVE", Mandate.next_run_at <= utcnow())
                .order_by(Mandate.next_run_at)
                .limit(50)
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    count = 0
    for m in due:
        user = await session.get(PspUser, m.user_id)
        assert user is not None
        run_no = m.runs + 1
        try:
            payee = await resolve_vpa(session, m.payee_vpa)
            txn = await pay(
                session,
                user,
                linked_id=m.linked_account_id,
                pin=None,
                payee=payee,
                amount_paise=m.amount_paise,
                note=m.note or "AutoPay",
                skip_pin=True,
                idempotency_key=f"mandate:{m.id}:{run_no}",
                txn_type=TxnType.mandate,
                mandate_id=m.id,
            )
            m.last_txn_id = txn.id
            m.last_status = txn.status.value
        except AppError as e:
            m.last_status = f"FAILED:{e.code}"
        m.runs = run_no
        m.next_run_at = m.next_run_at + FREQUENCIES[m.frequency]
        if m.next_run_at < utcnow():
            m.next_run_at = utcnow() + FREQUENCIES[m.frequency]
        count += 1
    await session.commit()
    return count


# ---------------------------------------------------------------- disputes


DISPUTE_REASONS = {
    "not_received": "Payee did not receive the money",
    "wrong_payee": "Paid to the wrong person",
    "fraud": "I did not make this payment",
    "duplicate": "Charged twice",
    "goods_not_delivered": "Goods or service not delivered",
    "other": "Other",
}


async def raise_dispute(
    session: AsyncSession, user: PspUser, txn_id: uuid.UUID, reason: str, description: str
) -> Dispute:
    txn = await transaction_for_user(session, user, txn_id)
    if txn.payer_user_id != user.id:
        raise Forbidden("Only the payer can raise a dispute")
    if reason not in DISPUTE_REASONS:
        raise AppError("Unknown dispute reason")
    if txn.status != TxnStatus.success:
        raise AppError("Only successful payments can be disputed")
    if await session.scalar(select(Dispute.id).where(Dispute.txn_id == txn.id)):
        raise Conflict("A dispute is already open for this payment")
    d = Dispute(txn_id=txn.id, user_id=user.id, reason=reason, description=description[:500])
    session.add(d)
    await session.flush()
    audit(session, "psp", user.id, "dispute.raised", str(txn.id), reason=reason)
    return d
