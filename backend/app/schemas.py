"""Request schemas (strict validation) and JSON serializers shared by the routers."""

from __future__ import annotations

import uuid
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field

from app.models import (
    Account,
    BankCustomer,
    CollectRequest,
    Dispute,
    LinkedAccount,
    Mandate,
    Notification,
    Transaction,
    Vpa,
)
from app.security import IFSC_RE, MOBILE_RE, PIN_RE, VPA_RE, mask_account, parse_amount_to_paise


def _amount(v: object) -> int:
    if isinstance(v, bool) or not isinstance(v, str | int | float):
        raise ValueError("amount must be a number or numeric string")
    return parse_amount_to_paise(v)


def _check(regex: Any, message: str) -> Any:
    def inner(v: str) -> str:
        if not regex.match(v):
            raise ValueError(message)
        return v

    return inner


AmountPaise = Annotated[int, BeforeValidator(_amount)]
Mobile = Annotated[
    str, AfterValidator(_check(MOBILE_RE, "Enter a valid 10-digit Indian mobile number"))
]
Pin = Annotated[str, AfterValidator(_check(PIN_RE, "UPI PIN must be 4 or 6 digits"))]
VpaStr = Annotated[
    str,
    BeforeValidator(lambda v: v.strip().lower() if isinstance(v, str) else v),
    AfterValidator(_check(VPA_RE, "Enter a valid UPI ID like name@paynova")),
]
Ifsc = Annotated[
    str,
    BeforeValidator(lambda v: v.strip().upper() if isinstance(v, str) else v),
    AfterValidator(_check(IFSC_RE, "Enter a valid 11-character IFSC")),
]
Note = Annotated[str | None, Field(default=None, max_length=80)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


# ---------------------------------------------------------------- psp


class OtpRequest(Strict):
    mobile: Mobile


class OtpVerify(Strict):
    mobile: Mobile
    challenge_id: uuid.UUID
    otp: str = Field(min_length=4, max_length=8)
    device_id: str = Field(min_length=8, max_length=80)


class ProfileUpdate(Strict):
    full_name: str = Field(min_length=2, max_length=80)
    handle: str | None = Field(default=None, min_length=3, max_length=50)


class VpaCreate(Strict):
    handle: str = Field(min_length=3, max_length=50)


class LinkRequest(Strict):
    account_id: uuid.UUID


class PinSet(Strict):
    challenge_id: uuid.UUID
    otp: str = Field(min_length=4, max_length=8)
    card_last6: str = Field(pattern=r"^\d{6}$")
    expiry: str = Field(pattern=r"^(0[1-9]|1[0-2])/\d{2}$")
    pin: Pin


class PinChange(Strict):
    old_pin: Pin
    new_pin: Pin


class PinOnly(Strict):
    pin: Pin


class PayeeRef(Strict):
    type: Literal["vpa", "mobile", "account"]
    vpa: VpaStr | None = None
    mobile: Mobile | None = None
    account_number: str | None = Field(default=None, pattern=r"^\d{9,18}$")
    ifsc: Ifsc | None = None


class PayRequest(Strict):
    payee: PayeeRef
    amount: AmountPaise
    note: Note
    source: Literal["bank", "wallet"] = "bank"
    linked_account_id: uuid.UUID | None = None
    pin: Pin | None = None
    order_ref: str | None = Field(default=None, max_length=40)  # gateway order (tr= in a QR)


class CollectCreate(Strict):
    payer_vpa: VpaStr
    amount: AmountPaise
    note: Note
    expiry_minutes: int | None = Field(default=None, ge=1, le=7 * 24 * 60)


class CollectApprove(Strict):
    linked_account_id: uuid.UUID
    pin: Pin


class SplitCreate(Strict):
    total: AmountPaise
    note: Note
    vpas: list[VpaStr] = Field(min_length=1, max_length=10)
    include_me: bool = True


class MandateCreate(Strict):
    linked_account_id: uuid.UUID
    pin: Pin
    payee_vpa: VpaStr
    amount: AmountPaise
    frequency: Literal["daily", "weekly", "monthly"]
    note: Note
    start_in_minutes: int = Field(default=0, ge=0, le=60 * 24 * 31)


class DisputeCreate(Strict):
    reason: str
    description: str = Field(default="", max_length=500)


class BlockCreate(Strict):
    vpa: VpaStr


class InsightQuestion(Strict):
    question: str = Field(min_length=3, max_length=300)


class TopupCreate(Strict):
    amount: AmountPaise


class TopupVerify(Strict):
    order_id: str = Field(max_length=64)
    payment_id: str = Field(max_length=64)
    signature: str = Field(max_length=128)


# ---------------------------------------------------------------- bank


class BankLogin(Strict):
    customer_id: str = Field(min_length=4, max_length=20)
    password: str = Field(min_length=6, max_length=128)


class BankOtpVerify(Strict):
    challenge_id: uuid.UUID
    otp: str = Field(min_length=4, max_length=8)


class BeneficiaryCreate(Strict):
    name: str = Field(min_length=2, max_length=80)
    nickname: str | None = Field(default=None, max_length=40)
    account_number: str = Field(pattern=r"^\d{9,18}$")
    ifsc: Ifsc


class TransferCreate(Strict):
    from_account_id: uuid.UUID
    beneficiary_id: uuid.UUID
    amount: AmountPaise
    mode: Literal["NEFT", "IMPS"]
    remarks: Note


class CardLimits(Strict):
    atm_limit: AmountPaise | None = None
    pos_limit: AmountPaise | None = None
    online_enabled: bool | None = None


class PasswordChange(Strict):
    old_password: str = Field(min_length=6, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class UpiToggle(Strict):
    enabled: bool


class NetbankingApprove(Strict):
    account_id: uuid.UUID


# ---------------------------------------------------------------- staff / gateway


class StaffLogin(Strict):
    email: str = Field(min_length=5, max_length=200)
    password: str = Field(min_length=6, max_length=128)


class DepositCreate(Strict):
    amount: AmountPaise
    note: str = Field(default="Cash deposit", max_length=80)


class CustomerCreate(Strict):
    full_name: str = Field(min_length=2, max_length=80)
    mobile: Mobile
    email: str | None = Field(default=None, max_length=200)
    account_type: Literal["savings", "current"] = "savings"
    initial_deposit: AmountPaise | None = None
    bank_code: str | None = Field(default=None, max_length=8)


class DisputeResolve(Strict):
    action: Literal["refund", "reject"]
    note: str = Field(default="", max_length=500)


class GatewayOrderCreate(BaseModel):
    amount: int = Field(gt=0, description="Amount in paise")
    currency: str = "INR"
    receipt: str | None = Field(default=None, max_length=40)
    notes: dict[str, Any] = Field(default_factory=dict, max_length=15)


class GatewayRefundCreate(BaseModel):
    amount: int | None = Field(default=None, gt=0, description="Paise; omit for a full refund")
    notes: dict[str, Any] = Field(default_factory=dict, max_length=15)


class CheckoutPay(Strict):
    method: Literal["upi_collect", "upi_qr", "card", "netbanking"]
    vpa: str | None = Field(default=None, max_length=80)
    card_number: str | None = Field(default=None, max_length=23)
    card_expiry: str | None = Field(default=None, max_length=5)
    card_cvv: str | None = Field(default=None, max_length=4)
    card_name: str | None = Field(default=None, max_length=80)
    bank_code: str | None = Field(default=None, max_length=8)
    simulate: Literal["success", "failure", "timeout"] | None = None
    contact: Mobile | None = Field(
        default=None, description="Payer mobile (optional): card OTP and payment SMS go here"
    )


class CheckoutOtp(Strict):
    otp: str = Field(min_length=4, max_length=8)


class CheckoutSimulate(Strict):
    outcome: Literal["success", "failure", "timeout"]


class WebhookCreate(Strict):
    url: str = Field(min_length=8, max_length=400, pattern=r"^https?://")
    events: list[str] = Field(default_factory=list)


class StoreOrderCreate(Strict):
    product_id: str = Field(max_length=40)


class StoreVerify(Strict):
    order_id: str = Field(max_length=40)
    payment_id: str = Field(max_length=40)
    signature: str = Field(max_length=128)


# ---------------------------------------------------------------- serializers


def account_json(a: Account, *, full: bool = False) -> dict[str, Any]:
    return {
        "id": str(a.id),
        "bank_code": a.bank.code,
        "bank_name": a.bank.name,
        "account_number": a.account_number if full else mask_account(a.account_number),
        "masked_number": mask_account(a.account_number),
        "ifsc": a.ifsc,
        "type": a.account_type.value,
        "label": a.label,
        "status": a.status.value,
        "upi_enabled": a.upi_enabled,
        "holder": a.customer.full_name if a.customer else None,
    }


def linked_json(la: LinkedAccount) -> dict[str, Any]:
    return {
        "id": str(la.id),
        "is_primary": la.is_primary,
        "pin_set": la.pin_hash is not None,
        "pin_locked_until": la.pin_locked_until.isoformat() if la.pin_locked_until else None,
        "account": account_json(la.account),
    }


def vpa_json(v: Vpa) -> dict[str, Any]:
    return {
        "id": str(v.id),
        "handle": v.handle,
        "is_primary": v.is_primary,
        "is_mobile": v.is_mobile,
        "status": v.status,
        "account_id": str(v.account_id) if v.account_id else None,
    }


def txn_json(
    t: Transaction, viewer: uuid.UUID | None = None, *, events: bool = False
) -> dict[str, Any]:
    direction = None
    if viewer is not None:
        direction = "debit" if t.payer_user_id == viewer else "credit"
    body: dict[str, Any] = {
        "id": str(t.id),
        "utr": t.utr,
        "rrn": t.rrn,
        "type": t.txn_type.value,
        "channel": t.channel,
        "status": t.status.value,
        "amount_paise": t.amount_paise,
        "note": t.note,
        "category": t.category,
        "direction": direction,
        "payer_name": t.payer_name,
        "payer_vpa": t.payer_vpa,
        "payee_name": t.payee_name,
        "payee_vpa": t.payee_vpa,
        "payer_bank": t.payer_bank_code,
        "payee_bank": t.payee_bank_code,
        "failure_code": t.failure_code,
        "failure_reason": t.failure_reason,
        "risk_score": t.risk_score,
        "latency_ms": t.latency_ms,
        "created_at": t.created_at.isoformat(),
        "completed_at": t.completed_at.isoformat() if t.completed_at else None,
    }
    if events:
        body["events"] = [
            {"status": e.status, "detail": e.detail, "at": e.created_at.isoformat()}
            for e in t.events
        ]
    return body


def collect_json(c: CollectRequest) -> dict[str, Any]:
    return {
        "id": str(c.id),
        "requester_vpa": c.requester_vpa,
        "requester_name": c.requester_name,
        "payer_vpa": c.payer_vpa,
        "payer_name": c.payer_name,
        "amount_paise": c.amount_paise,
        "note": c.note,
        "status": c.status,
        "split_group": str(c.split_group) if c.split_group else None,
        "txn_id": str(c.txn_id) if c.txn_id else None,
        "expires_at": c.expires_at.isoformat(),
        "created_at": c.created_at.isoformat(),
    }


def mandate_json(m: Mandate) -> dict[str, Any]:
    return {
        "id": str(m.id),
        "payee_vpa": m.payee_vpa,
        "payee_name": m.payee_name,
        "amount_paise": m.amount_paise,
        "frequency": m.frequency,
        "note": m.note,
        "status": m.status,
        "next_run_at": m.next_run_at.isoformat(),
        "runs": m.runs,
        "last_status": m.last_status,
        "linked_account_id": str(m.linked_account_id),
    }


def dispute_json(d: Dispute, txn: Transaction | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {
        "id": str(d.id),
        "txn_id": str(d.txn_id),
        "reason": d.reason,
        "description": d.description,
        "status": d.status,
        "resolution_note": d.resolution_note,
        "created_at": d.created_at.isoformat(),
        "resolved_at": d.resolved_at.isoformat() if d.resolved_at else None,
    }
    if txn is not None:
        body["txn"] = txn_json(txn)
    return body


def notification_json(n: Notification) -> dict[str, Any]:
    return {
        "id": str(n.id),
        "kind": n.kind,
        "title": n.title,
        "body": n.body,
        "link": n.link,
        "read": n.read,
        "created_at": n.created_at.isoformat(),
    }


def customer_json(c: BankCustomer) -> dict[str, Any]:
    return {
        "id": str(c.id),
        "customer_id": c.customer_ref,
        "full_name": c.full_name,
        "mobile": "XXXXXX" + c.mobile[-4:],
        "email": c.email,
        "kyc_status": c.kyc_status,
        "bank_code": c.bank.code,
    }
