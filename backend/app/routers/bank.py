"""Net-banking portals of the simulated banks (/api/bank/{bank_code})."""

from __future__ import annotations

import csv
import io
import uuid
from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Header, Query, Request
from fastapi.responses import Response
from sqlalchemy import select

from app import schemas as S
from app.audit import audit
from app.auth_service import consume_otp, create_otp, issue_tokens, otp_response
from app.bank import service as bank
from app.config import get_settings
from app.deps import BankCustomerDep, SessionDep, client_ip
from app.errors import AppError, Forbidden, NotFound, PaymentError, Unauthorized
from app.gateway import service as gw
from app.models import (
    Account,
    Bank,
    BankCustomer,
    Beneficiary,
    DebitCard,
    GatewayOrder,
    LinkedAccount,
    PspUser,
    TxnType,
    Vpa,
    utcnow,
)
from app.notify import alerts
from app.security import TokenClaims, hash_secret, mask_account, verify_secret
from app.switch import service as switch
from app.switch.service import Party, PaymentRequest

router = APIRouter(prefix="/api/bank/{bank_code}", tags=["Bank net-banking"])
public = APIRouter(prefix="/api/public", tags=["Public"])


@public.get("/banks", summary="Simulated banks (for portal theming)")
async def list_banks(session: SessionDep) -> list[dict[str, Any]]:
    rows = (
        await session.execute(select(Bank).where(Bank.is_internal.is_(False)).order_by(Bank.name))
    ).scalars()
    return [
        {
            "code": b.code,
            "name": b.name,
            "short_name": b.short_name,
            "theme": b.theme,
            "tagline": b.tagline,
            "ifsc_prefix": b.ifsc_prefix,
        }
        for b in rows
    ]


@router.get("/info")
async def bank_info(bank_code: str, session: SessionDep) -> dict[str, Any]:
    b = await bank.get_bank(session, bank_code)
    if b.is_internal:
        raise NotFound("Bank not found")
    return {
        "code": b.code,
        "name": b.name,
        "short_name": b.short_name,
        "theme": b.theme,
        "tagline": b.tagline,
        "ifsc_prefix": b.ifsc_prefix,
    }


# ---------------------------------------------------------------- auth (password + OTP 2FA)


@router.post("/auth/login")
async def login(
    bank_code: str, body: S.BankLogin, session: SessionDep, request: Request
) -> dict[str, object]:
    b = await bank.get_bank(session, bank_code)
    c = await session.scalar(
        select(BankCustomer).where(
            BankCustomer.customer_ref == body.customer_id.upper(), BankCustomer.bank_id == b.id
        )
    )
    now = utcnow()
    if c is not None and c.locked_until and c.locked_until > now:
        raise Unauthorized("Too many failed attempts; try again later")
    if c is None or not verify_secret(body.password, c.password_hash):
        if c is not None:
            c.failed_logins += 1
            if c.failed_logins >= get_settings().login_max_attempts:
                c.locked_until = now + timedelta(minutes=15)
                c.failed_logins = 0
                audit(session, "bank", c.id, "login.locked", ip=client_ip(request))
            await session.commit()
        raise Unauthorized("Customer ID or password is incorrect")
    c.failed_logins = 0
    otp, code = await create_otp(session, "bank", str(c.id), "bank-login")
    await session.commit()
    await alerts.notify_bank_login_otp(c.id, code)
    return {**otp_response(otp, code), "mobile_hint": "XXXXXX" + c.mobile[-4:]}


@router.post("/auth/verify")
async def verify(
    bank_code: str, body: S.BankOtpVerify, session: SessionDep, request: Request
) -> dict[str, object]:
    b = await bank.get_bank(session, bank_code)
    from app.models import Otp

    otp = await session.get(Otp, body.challenge_id)
    if otp is None:
        raise Unauthorized("OTP challenge not found")
    c = await session.get(BankCustomer, uuid.UUID(otp.subject))
    if c is None or c.bank_id != b.id:
        raise Unauthorized("OTP challenge not found")
    await consume_otp(session, body.challenge_id, str(c.id), "bank-login", body.otp)
    audit(session, "bank", c.id, "login", ip=client_ip(request))
    tokens = await issue_tokens(session, TokenClaims(c.id, "bank", "bank_customer", b.code))
    await session.commit()
    return tokens


# ---------------------------------------------------------------- dashboard & accounts


async def _own_account(
    session: SessionDep, customer: BankCustomer, account_id: uuid.UUID
) -> Account:
    acct = await session.get(Account, account_id)
    if acct is None or acct.customer_id != customer.id:
        raise NotFound("Account not found")
    return acct


@router.get("/me")
async def me(session: SessionDep, customer: BankCustomerDep) -> dict[str, Any]:
    accounts = await bank.customer_accounts(session, customer.id)
    recent = await bank.recent_transactions_for_accounts(session, [a.id for a in accounts], 8)
    own = {a.id for a in accounts}
    return {
        "customer": S.customer_json(customer),
        "accounts": [
            {
                **S.account_json(a, full=True),
                "balance_paise": a.balance_paise,
                "daily_limit_paise": a.daily_limit_paise,
            }
            for a in accounts
        ],
        "recent": [
            {**S.txn_json(t), "direction": "debit" if t.payer_account_id in own else "credit"}
            for t in recent
        ],
    }


@router.get("/accounts/{account_id}/statement")
async def statement(
    account_id: uuid.UUID,
    session: SessionDep,
    customer: BankCustomerDep,
    start: datetime | None = None,
    end: datetime | None = None,
    format: str = Query(default="json", pattern="^(json|csv)$"),
) -> Any:
    acct = await _own_account(session, customer, account_id)
    lines = await bank.statement(session, acct.id, start, end)
    if format == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(
            ["Date", "Narration", "Mode", "UTR", "Debit (INR)", "Credit (INR)", "Balance (INR)"]
        )
        for ln in reversed(lines):
            w.writerow(
                [
                    ln["date"],
                    ln["narration"],
                    ln["mode"],
                    ln["utr"] or "",
                    f"{int(ln['debit_paise']) / 100:.2f}" if ln["debit_paise"] else "",
                    f"{int(ln['credit_paise']) / 100:.2f}" if ln["credit_paise"] else "",
                    f"{int(ln['balance_paise']) / 100:.2f}",
                ]
            )
        return Response(
            buf.getvalue(),
            media_type="text/csv",
            headers={
                "Content-Disposition": (
                    f'attachment; filename="statement-{acct.account_number[-4:]}.csv"'
                )
            },
        )
    return {
        "account": {
            **S.account_json(acct, full=True),
            "balance_paise": acct.balance_paise,
            "holder": customer.full_name,
        },
        "lines": lines,
    }


# ---------------------------------------------------------------- beneficiaries & transfers


def _beneficiary_json(b: Beneficiary) -> dict[str, Any]:
    cooling = b.active_after > utcnow()
    return {
        "id": str(b.id),
        "name": b.name,
        "nickname": b.nickname,
        "account_number": mask_account(b.account_number),
        "ifsc": b.ifsc,
        "active_after": b.active_after.isoformat(),
        "cooling": cooling,
        "cooling_limit_paise": get_settings().beneficiary_cooling_limit_paise if cooling else None,
    }


@router.get("/beneficiaries")
async def beneficiaries(session: SessionDep, customer: BankCustomerDep) -> list[dict[str, Any]]:
    rows = (
        (
            await session.execute(
                select(Beneficiary)
                .where(Beneficiary.customer_id == customer.id)
                .order_by(Beneficiary.created_at)
            )
        )
        .scalars()
        .all()
    )
    return [_beneficiary_json(b) for b in rows]


@router.post("/beneficiaries", status_code=201)
async def add_beneficiary(
    body: S.BeneficiaryCreate, session: SessionDep, customer: BankCustomerDep
) -> dict[str, Any]:
    target = await bank.find_account(session, body.account_number, body.ifsc)
    if target is None:
        raise AppError("No account found for this account number and IFSC")
    if target.customer_id == customer.id:
        raise AppError("Use 'own account transfer' for your own accounts")
    exists = await session.scalar(
        select(Beneficiary).where(
            Beneficiary.customer_id == customer.id,
            Beneficiary.account_number == body.account_number,
            Beneficiary.ifsc == body.ifsc,
        )
    )
    if exists:
        raise AppError("Beneficiary already added")
    b = Beneficiary(
        customer_id=customer.id,
        name=body.name,
        nickname=body.nickname,
        account_number=body.account_number,
        ifsc=body.ifsc,
        active_after=bank.beneficiary_active_after(),
    )
    session.add(b)
    audit(session, "bank", customer.id, "beneficiary.added", body.ifsc)
    await session.commit()
    return {
        **_beneficiary_json(b),
        "registered_name": target.customer.full_name if target.customer else None,
    }


@router.delete("/beneficiaries/{beneficiary_id}", status_code=204)
async def delete_beneficiary(
    beneficiary_id: uuid.UUID, session: SessionDep, customer: BankCustomerDep
) -> None:
    b = await session.get(Beneficiary, beneficiary_id)
    if b is None or b.customer_id != customer.id:
        raise NotFound("Beneficiary not found")
    await session.delete(b)
    await session.commit()


@router.post("/transfers", status_code=201, summary="NEFT / IMPS transfer to a beneficiary")
async def transfer(
    body: S.TransferCreate,
    session: SessionDep,
    customer: BankCustomerDep,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key", max_length=80)] = None,
) -> dict[str, Any]:
    s = get_settings()
    src = await _own_account(session, customer, body.from_account_id)
    b = await session.get(Beneficiary, body.beneficiary_id)
    if b is None or b.customer_id != customer.id:
        raise NotFound("Beneficiary not found")
    if b.active_after > utcnow() and body.amount > s.beneficiary_cooling_limit_paise:
        raise PaymentError("BC")
    dest = await bank.find_account(session, b.account_number, b.ifsc)
    if dest is None:
        raise AppError("Beneficiary account no longer exists")
    payee_name = dest.customer.full_name if dest.customer else b.name
    await session.commit()
    txn = await switch.execute(
        PaymentRequest(
            payer=Party(src.id, customer.full_name, src.bank.code),
            payee=Party(dest.id, payee_name, dest.bank.code),
            amount_paise=body.amount,
            txn_type=TxnType(body.mode),
            channel="netbanking",
            note=body.remarks or f"{body.mode} to {b.nickname or b.name}",
            category="transfer",
            enforce_user_limits=False,
            idempotency_scope=f"bank:{customer.id}" if idempotency_key else None,
            idempotency_key=idempotency_key,
        )
    )
    audit(session, "bank", customer.id, "transfer", txn.utr, mode=body.mode, amount=body.amount)
    await session.commit()
    return S.txn_json(txn, events=True)


# ---------------------------------------------------------------- cards


def _card_json(c: DebitCard, acct: Account) -> dict[str, Any]:
    return {
        "id": str(c.id),
        "masked": f"XXXX XXXX XX{c.last6[:2]} {c.last6[2:]}",
        "expiry": c.expiry,
        "network": c.network,
        "status": c.status,
        "atm_limit_paise": c.atm_limit_paise,
        "pos_limit_paise": c.pos_limit_paise,
        "online_enabled": c.online_enabled,
        "account": mask_account(acct.account_number),
    }


async def _own_card(
    session: SessionDep, customer: BankCustomer, card_id: uuid.UUID
) -> tuple[DebitCard, Account]:
    card = await session.get(DebitCard, card_id)
    acct = await session.get(Account, card.account_id) if card else None
    if card is None or acct is None or acct.customer_id != customer.id:
        raise NotFound("Card not found")
    return card, acct


@router.get("/cards")
async def cards(session: SessionDep, customer: BankCustomerDep) -> list[dict[str, Any]]:
    rows = (
        (
            await session.execute(
                select(DebitCard, Account)
                .join(Account, Account.id == DebitCard.account_id)
                .where(Account.customer_id == customer.id)
            )
        )
        .unique()
        .all()
    )
    return [_card_json(c, a) for c, a in rows]


@router.post("/cards/{card_id}/{action}")
async def card_action(
    card_id: uuid.UUID, action: str, session: SessionDep, customer: BankCustomerDep
) -> dict[str, Any]:
    card, acct = await _own_card(session, customer, card_id)
    if action not in {"block", "unblock"}:
        raise NotFound("Unknown action")
    card.status = "blocked" if action == "block" else "active"
    audit(session, "bank", customer.id, f"card.{action}", str(card.id))
    await session.commit()
    return _card_json(card, acct)


@router.patch("/cards/{card_id}")
async def card_limits(
    card_id: uuid.UUID, body: S.CardLimits, session: SessionDep, customer: BankCustomerDep
) -> dict[str, Any]:
    card, acct = await _own_card(session, customer, card_id)
    if body.atm_limit is not None:
        if body.atm_limit > 1_00_000_00:
            raise AppError("ATM limit cannot exceed Rs 1,00,000")
        card.atm_limit_paise = body.atm_limit
    if body.pos_limit is not None:
        if body.pos_limit > 5_00_000_00:
            raise AppError("POS limit cannot exceed Rs 5,00,000")
        card.pos_limit_paise = body.pos_limit
    if body.online_enabled is not None:
        card.online_enabled = body.online_enabled
    audit(session, "bank", customer.id, "card.limits", str(card.id))
    await session.commit()
    return _card_json(card, acct)


@router.post(
    "/accounts/{account_id}/cheque-book", status_code=201, summary="Cheque book request (stub)"
)
async def cheque_book(
    account_id: uuid.UUID, session: SessionDep, customer: BankCustomerDep
) -> dict[str, Any]:
    acct = await _own_account(session, customer, account_id)
    audit(session, "bank", customer.id, "chequebook.requested", acct.account_number[-4:])
    await session.commit()
    return {
        "reference": "CHQ" + bank.new_ref(9),
        "leaves": 25,
        "message": "Cheque book will be dispatched to your registered address in 5-7 "
        "working days (simulated).",
    }


# ---------------------------------------------------------------- profile & UPI


@router.get("/profile")
async def profile(session: SessionDep, customer: BankCustomerDep) -> dict[str, Any]:
    return {**S.customer_json(customer), "member_since": customer.created_at.date().isoformat()}


@router.post("/profile/password")
async def change_password(
    body: S.PasswordChange, session: SessionDep, customer: BankCustomerDep
) -> dict[str, str]:
    if not verify_secret(body.old_password, customer.password_hash):
        raise AppError("Current password is incorrect")
    customer.password_hash = hash_secret(body.new_password)
    audit(session, "bank", customer.id, "password.changed")
    await session.commit()
    return {"status": "ok"}


@router.get("/upi", summary="UPI apps linked to your accounts")
async def upi(session: SessionDep, customer: BankCustomerDep) -> list[dict[str, Any]]:
    accounts = await bank.customer_accounts(session, customer.id)
    out = []
    for a in accounts:
        links = (
            (
                await session.execute(
                    select(LinkedAccount, PspUser)
                    .join(PspUser, PspUser.id == LinkedAccount.user_id)
                    .where(LinkedAccount.account_id == a.id)
                )
            )
            .unique()
            .all()
        )
        apps = []
        for la, user in links:
            handles = (
                (await session.execute(select(Vpa.handle).where(Vpa.user_id == user.id)))
                .scalars()
                .all()
            )
            apps.append(
                {
                    "app": get_settings().psp_name,
                    "vpas": list(handles),
                    "linked_at": la.created_at.isoformat(),
                    "pin_set": la.pin_hash is not None,
                }
            )
        out.append({"account": S.account_json(a), "upi_enabled": a.upi_enabled, "apps": apps})
    return out


@router.post("/accounts/{account_id}/upi")
async def toggle_upi(
    account_id: uuid.UUID, body: S.UpiToggle, session: SessionDep, customer: BankCustomerDep
) -> dict[str, Any]:
    acct = await _own_account(session, customer, account_id)
    acct.upi_enabled = body.enabled
    audit(
        session, "bank", customer.id, "upi.toggled", acct.account_number[-4:], enabled=body.enabled
    )
    await session.commit()
    return S.account_json(acct)


# ---------------------------------------------------------------- gateway netbanking authorisation


@router.get("/gateway-payments/{payment_id}")
async def gateway_payment(
    bank_code: str, payment_id: str, session: SessionDep, customer: BankCustomerDep
) -> dict[str, Any]:
    p = await gw.get_payment(session, payment_id)
    if p.bank_code != bank_code.upper():
        raise Forbidden("This payment was started for a different bank")
    order = await session.get(GatewayOrder, p.order_id)
    merchant = await session.get(PspUser, order.merchant_user_id) if order else None
    accounts = await bank.customer_accounts(session, customer.id)
    return {
        "payment": gw.payment_json(p, order),
        "merchant": merchant.full_name if merchant else None,
        "accounts": [{**S.account_json(a), "balance_paise": a.balance_paise} for a in accounts],
    }


@router.post("/gateway-payments/{payment_id}/approve")
async def approve_gateway(
    bank_code: str,
    payment_id: str,
    body: S.NetbankingApprove,
    session: SessionDep,
    customer: BankCustomerDep,
) -> dict[str, Any]:
    p = await gw.netbanking_approve(session, customer, payment_id, body.account_id)
    audit(session, "bank", customer.id, "netbanking.approved", payment_id)
    await session.commit()
    return gw.payment_json(p, await session.get(GatewayOrder, p.order_id))


@router.post("/gateway-payments/{payment_id}/decline")
async def decline_gateway(
    bank_code: str, payment_id: str, session: SessionDep, customer: BankCustomerDep
) -> dict[str, Any]:
    p = await gw.netbanking_decline(session, payment_id)
    return gw.payment_json(p, await session.get(GatewayOrder, p.order_id))
