"""ORM models. Money is always integer paise (BIGINT); never floats.

Module boundaries (one database, separate ownership):
- bank-core: Bank, BankCustomer, Account, DebitCard, Beneficiary
- ledger: JournalEntry, JournalLine (+ Account.balance_paise maintained only by the ledger)
- switch: Vpa, Transaction, TxnEvent, IdempotencyKey, CollectRequest, Mandate, Dispute
- psp-app: PspUser, LinkedAccount, Otp, Notification, BlockedPayee
- notify: SmsMessage (every SMS the platform sends, demo inbox or real provider)
- platform: StaffUser, RefreshToken, AuditLog, GatewayOrder
"""

from __future__ import annotations

import enum
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def utcnow() -> datetime:
    return datetime.now(UTC)


def _uuid() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def _ts(**kw: Any) -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, **kw)


def _enum(e: type[enum.Enum], name: str) -> Enum:
    return Enum(e, name=name, values_callable=lambda x: [m.value for m in x])


class AccountType(enum.StrEnum):
    savings = "savings"
    current = "current"
    wallet = "wallet"
    system = "system"


class AccountStatus(enum.StrEnum):
    active = "active"
    frozen = "frozen"
    closed = "closed"


class TxnStatus(enum.StrEnum):
    initiated = "INITIATED"
    debited = "DEBITED"
    credited = "CREDITED"
    success = "SUCCESS"
    failed = "FAILED"
    reversed = "REVERSED"


class TxnType(enum.StrEnum):
    pay = "PAY"
    collect = "COLLECT"
    mandate = "MANDATE"
    neft = "NEFT"
    imps = "IMPS"
    deposit = "DEPOSIT"
    topup = "TOPUP"
    gateway = "GATEWAY"
    refund = "REFUND"


class Role(enum.StrEnum):
    user = "user"
    bank_customer = "bank_customer"
    bank_staff = "bank_staff"
    platform_admin = "platform_admin"


# ---------------------------------------------------------------- bank-core


class Bank(Base):
    __tablename__ = "banks"
    id: Mapped[uuid.UUID] = _uuid()
    code: Mapped[str] = mapped_column(String(8), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    short_name: Mapped[str] = mapped_column(String(40))
    ifsc_prefix: Mapped[str] = mapped_column(String(4), unique=True)
    theme: Mapped[str] = mapped_column(String(20), default="aurora")
    tagline: Mapped[str] = mapped_column(String(200), default="")
    is_internal: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = _ts()


class BankCustomer(Base):
    __tablename__ = "bank_customers"
    id: Mapped[uuid.UUID] = _uuid()
    bank_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("banks.id", ondelete="CASCADE"))
    customer_ref: Mapped[str] = mapped_column(String(20), unique=True)
    full_name: Mapped[str] = mapped_column(String(120))
    mobile: Mapped[str] = mapped_column(String(10), index=True)
    email: Mapped[str | None] = mapped_column(String(200))
    password_hash: Mapped[str] = mapped_column(String(255))
    kyc_status: Mapped[str] = mapped_column(String(20), default="verified")
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _ts()
    bank: Mapped[Bank] = relationship(lazy="joined")


class Account(Base):
    """A ledger account. Customer accounts belong to a bank customer; wallets to a PSP user;
    system accounts (bank settlement, cash, gateway clearing) may go negative."""

    __tablename__ = "accounts"
    __table_args__ = (
        CheckConstraint("allow_negative OR balance_paise >= 0", name="ck_accounts_no_overdraft"),
        CheckConstraint("daily_limit_paise > 0", name="ck_accounts_daily_limit_positive"),
    )
    id: Mapped[uuid.UUID] = _uuid()
    bank_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("banks.id", ondelete="CASCADE"))
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("bank_customers.id", ondelete="CASCADE"), index=True
    )
    wallet_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("psp_users.id", ondelete="CASCADE"), unique=True
    )
    account_number: Mapped[str] = mapped_column(String(20), unique=True)
    ifsc: Mapped[str] = mapped_column(String(11), index=True)
    account_type: Mapped[AccountType] = mapped_column(_enum(AccountType, "account_type"))
    label: Mapped[str] = mapped_column(String(120))
    system_code: Mapped[str | None] = mapped_column(String(40))
    # Cached projection of SUM(journal_lines.amount_paise); written only by app.ledger.
    balance_paise: Mapped[int] = mapped_column(BigInteger, default=0)
    allow_negative: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[AccountStatus] = mapped_column(
        _enum(AccountStatus, "account_status"), default=AccountStatus.active
    )
    upi_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    daily_limit_paise: Mapped[int] = mapped_column(BigInteger, default=10_00_000_00)
    created_at: Mapped[datetime] = _ts()
    bank: Mapped[Bank] = relationship(lazy="joined")
    customer: Mapped[BankCustomer | None] = relationship(lazy="joined")


class DebitCard(Base):
    __tablename__ = "debit_cards"
    id: Mapped[uuid.UUID] = _uuid()
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"))
    last6: Mapped[str] = mapped_column(String(6))
    expiry: Mapped[str] = mapped_column(String(5))  # MM/YY
    network: Mapped[str] = mapped_column(String(20), default="NovaCard")
    status: Mapped[str] = mapped_column(String(20), default="active")
    atm_limit_paise: Mapped[int] = mapped_column(BigInteger, default=40_000_00)
    pos_limit_paise: Mapped[int] = mapped_column(BigInteger, default=1_00_000_00)
    online_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = _ts()


class Beneficiary(Base):
    __tablename__ = "beneficiaries"
    __table_args__ = (UniqueConstraint("customer_id", "account_number", "ifsc"),)
    id: Mapped[uuid.UUID] = _uuid()
    customer_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("bank_customers.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(120))
    nickname: Mapped[str | None] = mapped_column(String(60))
    account_number: Mapped[str] = mapped_column(String(20))
    ifsc: Mapped[str] = mapped_column(String(11))
    active_after: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _ts()


# ---------------------------------------------------------------- ledger


class JournalEntry(Base):
    __tablename__ = "journal_entries"
    id: Mapped[uuid.UUID] = _uuid()
    txn_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("transactions.id", ondelete="RESTRICT"), index=True
    )
    kind: Mapped[str] = mapped_column(String(30))
    narration: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = _ts(index=True)
    lines: Mapped[list[JournalLine]] = relationship(back_populates="entry", lazy="selectin")


class JournalLine(Base):
    __tablename__ = "journal_lines"
    __table_args__ = (
        CheckConstraint("amount_paise <> 0", name="ck_journal_lines_nonzero"),
        Index("ix_journal_lines_account_created", "account_id", "created_at"),
    )
    id: Mapped[uuid.UUID] = _uuid()
    entry_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("journal_entries.id", ondelete="RESTRICT"), index=True
    )
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id", ondelete="RESTRICT"))
    amount_paise: Mapped[int] = mapped_column(BigInteger)  # +credit / -debit
    balance_after_paise: Mapped[int] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = _ts()
    entry: Mapped[JournalEntry] = relationship(back_populates="lines")


# ---------------------------------------------------------------- psp-app


class PspUser(Base):
    __tablename__ = "psp_users"
    id: Mapped[uuid.UUID] = _uuid()
    mobile: Mapped[str] = mapped_column(String(10), unique=True)
    full_name: Mapped[str | None] = mapped_column(String(120))
    role: Mapped[Role] = mapped_column(_enum(Role, "role"), default=Role.user)
    device_id: Mapped[str | None] = mapped_column(String(80))
    device_bound_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_merchant: Mapped[bool] = mapped_column(Boolean, default=False)
    merchant_category: Mapped[str | None] = mapped_column(String(40))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = _ts()


class LinkedAccount(Base):
    __tablename__ = "linked_accounts"
    __table_args__ = (UniqueConstraint("user_id", "account_id"),)
    id: Mapped[uuid.UUID] = _uuid()
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("psp_users.id", ondelete="CASCADE"), index=True
    )
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"))
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False)
    pin_hash: Mapped[str | None] = mapped_column(String(255))
    pin_set_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    pin_failed_attempts: Mapped[int] = mapped_column(Integer, default=0)
    pin_locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _ts()
    account: Mapped[Account] = relationship(lazy="joined")


class Otp(Base):
    __tablename__ = "otps"
    id: Mapped[uuid.UUID] = _uuid()
    channel: Mapped[str] = mapped_column(String(20))  # psp / bank / pin
    subject: Mapped[str] = mapped_column(String(80), index=True)
    purpose: Mapped[str] = mapped_column(String(40))
    code_hash: Mapped[str] = mapped_column(String(255))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _ts()


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[uuid.UUID] = _uuid()
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("psp_users.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(30))
    title: Mapped[str] = mapped_column(String(160))
    body: Mapped[str] = mapped_column(String(500))
    link: Mapped[str | None] = mapped_column(String(200))
    read: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = _ts(index=True)


class SmsMessage(Base):
    """One outgoing SMS. With the demo provider this table *is* the delivery channel (the in-app
    SMS inbox); with a real provider it is a copy of what was sent and its outcome."""

    __tablename__ = "sms_messages"
    __table_args__ = (Index("ix_sms_messages_to_mobile_created", "to_mobile", "created_at"),)
    id: Mapped[uuid.UUID] = _uuid()
    to_mobile: Mapped[str] = mapped_column(String(10))
    sender: Mapped[str] = mapped_column(String(20))  # header, e.g. PAYNVA / AURB-ALERT
    body: Mapped[str] = mapped_column(Text)
    # otp / debit / credit / reversal / refund / collect / gateway
    kind: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20))  # delivered (demo) / sent / failed
    provider: Mapped[str] = mapped_column(String(20))  # demo / twilio
    provider_ref: Mapped[str | None] = mapped_column(String(64))
    error: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = _ts()


class BlockedPayee(Base):
    __tablename__ = "blocked_payees"
    __table_args__ = (UniqueConstraint("user_id", "vpa"),)
    id: Mapped[uuid.UUID] = _uuid()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("psp_users.id", ondelete="CASCADE"))
    vpa: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = _ts()


# ---------------------------------------------------------------- switch


class Vpa(Base):
    __tablename__ = "vpas"
    id: Mapped[uuid.UUID] = _uuid()
    handle: Mapped[str] = mapped_column(String(80), unique=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("psp_users.id", ondelete="CASCADE"), index=True
    )
    # Account that receives credits for this VPA (None -> user's primary linked account).
    account_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL")
    )
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False)
    is_mobile: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(20), default="active")
    created_at: Mapped[datetime] = _ts()


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="ck_transactions_amount_positive"),
        Index("ix_transactions_payer_created", "payer_account_id", "created_at"),
        Index("ix_transactions_payee_created", "payee_account_id", "created_at"),
        Index("ix_transactions_status_created", "status", "created_at"),
    )
    id: Mapped[uuid.UUID] = _uuid()
    utr: Mapped[str] = mapped_column(String(12), unique=True)
    rrn: Mapped[str] = mapped_column(String(12), unique=True)
    txn_type: Mapped[TxnType] = mapped_column(_enum(TxnType, "txn_type"))
    channel: Mapped[str] = mapped_column(String(20), default="upi")
    status: Mapped[TxnStatus] = mapped_column(_enum(TxnStatus, "txn_status"))
    amount_paise: Mapped[int] = mapped_column(BigInteger)
    note: Mapped[str | None] = mapped_column(String(120))
    category: Mapped[str | None] = mapped_column(String(40))
    initiator_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("psp_users.id", ondelete="SET NULL"), index=True
    )
    payer_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("psp_users.id", ondelete="SET NULL"), index=True
    )
    payee_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("psp_users.id", ondelete="SET NULL"), index=True
    )
    payer_vpa: Mapped[str | None] = mapped_column(String(80))
    payee_vpa: Mapped[str | None] = mapped_column(String(80))
    payer_name: Mapped[str | None] = mapped_column(String(120))
    payee_name: Mapped[str | None] = mapped_column(String(120))
    payer_account_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("accounts.id"))
    payee_account_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("accounts.id"))
    payer_bank_code: Mapped[str | None] = mapped_column(String(8))
    payee_bank_code: Mapped[str | None] = mapped_column(String(8))
    failure_code: Mapped[str | None] = mapped_column(String(8))
    failure_reason: Mapped[str | None] = mapped_column(String(200))
    risk_score: Mapped[int] = mapped_column(Integer, default=0)
    latency_ms: Mapped[int | None] = mapped_column(Integer)
    collect_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    mandate_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = _ts(index=True)
    updated_at: Mapped[datetime] = _ts(onupdate=utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    events: Mapped[list[TxnEvent]] = relationship(
        lazy="selectin", order_by="TxnEvent.created_at", cascade="all, delete-orphan"
    )


class TxnEvent(Base):
    __tablename__ = "txn_events"
    id: Mapped[uuid.UUID] = _uuid()
    txn_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("transactions.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[str] = mapped_column(String(20))
    detail: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = _ts()


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"
    scope: Mapped[str] = mapped_column(String(80), primary_key=True)
    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    request_hash: Mapped[str] = mapped_column(String(64))
    txn_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("transactions.id", ondelete="CASCADE")
    )
    created_at: Mapped[datetime] = _ts()


class CollectRequest(Base):
    __tablename__ = "collect_requests"
    __table_args__ = (CheckConstraint("amount_paise > 0", name="ck_collect_amount_positive"),)
    id: Mapped[uuid.UUID] = _uuid()
    requester_user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("psp_users.id", ondelete="CASCADE"), index=True
    )
    requester_vpa: Mapped[str] = mapped_column(String(80))
    requester_name: Mapped[str] = mapped_column(String(120))
    payer_user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("psp_users.id", ondelete="CASCADE"), index=True
    )
    payer_vpa: Mapped[str] = mapped_column(String(80))
    payer_name: Mapped[str] = mapped_column(String(120))
    amount_paise: Mapped[int] = mapped_column(BigInteger)
    note: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(20), default="PENDING")
    split_group: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    txn_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("transactions.id"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _ts()
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Mandate(Base):
    __tablename__ = "mandates"
    __table_args__ = (CheckConstraint("amount_paise > 0", name="ck_mandate_amount_positive"),)
    id: Mapped[uuid.UUID] = _uuid()
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("psp_users.id", ondelete="CASCADE"), index=True
    )
    linked_account_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("linked_accounts.id", ondelete="CASCADE")
    )
    payee_vpa: Mapped[str] = mapped_column(String(80))
    payee_name: Mapped[str] = mapped_column(String(120))
    amount_paise: Mapped[int] = mapped_column(BigInteger)
    note: Mapped[str | None] = mapped_column(String(120))
    frequency: Mapped[str] = mapped_column(String(10))  # daily / weekly / monthly
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")
    next_run_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    runs: Mapped[int] = mapped_column(Integer, default=0)
    last_txn_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    last_status: Mapped[str | None] = mapped_column(String(20))
    created_at: Mapped[datetime] = _ts()


class Dispute(Base):
    __tablename__ = "disputes"
    id: Mapped[uuid.UUID] = _uuid()
    txn_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("transactions.id"), unique=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("psp_users.id", ondelete="CASCADE"))
    reason: Mapped[str] = mapped_column(String(40))
    description: Mapped[str] = mapped_column(String(500), default="")
    status: Mapped[str] = mapped_column(String(20), default="OPEN")
    resolution_note: Mapped[str | None] = mapped_column(String(500))
    refund_txn_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = _ts()
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ---------------------------------------------------------------- platform


class StaffUser(Base):
    __tablename__ = "staff_users"
    id: Mapped[uuid.UUID] = _uuid()
    email: Mapped[str] = mapped_column(String(200), unique=True)
    full_name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[Role] = mapped_column(_enum(Role, "role"))
    bank_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("banks.id", ondelete="CASCADE"))
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = _ts()
    bank: Mapped[Bank | None] = relationship(lazy="joined")


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"
    id: Mapped[uuid.UUID] = _uuid()
    subject_kind: Mapped[str] = mapped_column(String(20))  # psp / bank / staff
    subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True)
    family_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _ts()


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[uuid.UUID] = _uuid()
    actor_kind: Mapped[str] = mapped_column(String(20))
    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    action: Mapped[str] = mapped_column(String(60), index=True)
    target: Mapped[str | None] = mapped_column(String(120))
    meta: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    ip: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = _ts(index=True)


# ---------------------------------------------------------------- gateway (PayNova Checkout)


class MerchantKey(Base):
    """API key pair. The secret is never stored: it is derived as HMAC(master, key_id) and shown
    once at creation, so a DB leak alone does not reveal signing secrets."""

    __tablename__ = "merchant_keys"
    id: Mapped[uuid.UUID] = _uuid()
    merchant_user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("psp_users.id", ondelete="CASCADE"), index=True
    )
    key_id: Mapped[str] = mapped_column(String(40), unique=True)
    mode: Mapped[str] = mapped_column(String(10), default="test")
    status: Mapped[str] = mapped_column(String(10), default="active")
    created_at: Mapped[datetime] = _ts()
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WebhookEndpoint(Base):
    __tablename__ = "webhook_endpoints"
    id: Mapped[uuid.UUID] = _uuid()
    merchant_user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("psp_users.id", ondelete="CASCADE"), index=True
    )
    url: Mapped[str] = mapped_column(String(400))
    secret: Mapped[str] = mapped_column(String(80))
    events: Mapped[list[str]] = mapped_column(JSONB, default=list)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = _ts()


class GatewayOrder(Base):
    __tablename__ = "gateway_orders"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="ck_gateway_amount_positive"),
        UniqueConstraint("merchant_user_id", "idempotency_key", name="uq_gateway_order_idem"),
    )
    id: Mapped[uuid.UUID] = _uuid()
    public_id: Mapped[str] = mapped_column(String(40), unique=True)  # order_XXXX
    provider: Mapped[str] = mapped_column(String(20), default="demo")
    provider_order_id: Mapped[str | None] = mapped_column(String(64), unique=True)
    merchant_user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("psp_users.id", ondelete="CASCADE"), index=True
    )
    key_id: Mapped[str | None] = mapped_column(String(40))
    purpose: Mapped[str] = mapped_column(String(20), default="merchant")  # merchant / topup
    credit_account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    amount_paise: Mapped[int] = mapped_column(BigInteger)
    amount_paid_paise: Mapped[int] = mapped_column(BigInteger, default=0)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    receipt: Mapped[str | None] = mapped_column(String(80))
    notes: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    idempotency_key: Mapped[str | None] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(20), default="created")  # created/attempted/paid
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("psp_users.id"))
    created_at: Mapped[datetime] = _ts(index=True)


class GatewayPayment(Base):
    __tablename__ = "gateway_payments"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="ck_gateway_payment_amount_positive"),
        CheckConstraint(
            "refunded_paise >= 0 AND refunded_paise <= amount_paise",
            name="ck_gateway_payment_refund_bounds",
        ),
    )
    id: Mapped[uuid.UUID] = _uuid()
    public_id: Mapped[str] = mapped_column(String(40), unique=True)  # pay_XXXX
    order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("gateway_orders.id", ondelete="CASCADE"), index=True
    )
    merchant_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("psp_users.id"), index=True)
    method: Mapped[str] = mapped_column(String(20))  # upi / card / netbanking / wallet
    flow: Mapped[str | None] = mapped_column(String(20))  # collect / qr / otp / redirect
    status: Mapped[str] = mapped_column(String(20), default="created")
    # created -> pending/requires_otp/requires_bank_auth -> captured | failed; refunded flags
    amount_paise: Mapped[int] = mapped_column(BigInteger)
    refunded_paise: Mapped[int] = mapped_column(BigInteger, default=0)
    vpa: Mapped[str | None] = mapped_column(String(80))
    card_last4: Mapped[str | None] = mapped_column(String(4))
    card_network: Mapped[str | None] = mapped_column(String(20))
    bank_code: Mapped[str | None] = mapped_column(String(8))
    simulate: Mapped[str | None] = mapped_column(String(10))
    otp_hash: Mapped[str | None] = mapped_column(String(255))
    contact_mobile: Mapped[str | None] = mapped_column(String(10))  # optional, for SMS
    collect_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    txn_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("transactions.id"))
    error_code: Mapped[str | None] = mapped_column(String(40))
    error_description: Mapped[str | None] = mapped_column(String(200))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _ts(index=True)
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class GatewayRefund(Base):
    __tablename__ = "gateway_refunds"
    __table_args__ = (CheckConstraint("amount_paise > 0", name="ck_gateway_refund_positive"),)
    id: Mapped[uuid.UUID] = _uuid()
    public_id: Mapped[str] = mapped_column(String(40), unique=True)  # rfnd_XXXX
    payment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("gateway_payments.id", ondelete="CASCADE"), index=True
    )
    amount_paise: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(20), default="processed")
    notes: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    txn_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("transactions.id"))
    provider_refund_id: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = _ts()


class WebhookDelivery(Base):
    __tablename__ = "webhook_deliveries"
    id: Mapped[uuid.UUID] = _uuid()
    endpoint_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("webhook_endpoints.id", ondelete="CASCADE"), index=True
    )
    event_id: Mapped[str] = mapped_column(String(40))
    event: Mapped[str] = mapped_column(String(40))
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    status: Mapped[str] = mapped_column(String(20), default="pending")  # delivered/failed
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    last_status_code: Mapped[int | None] = mapped_column(Integer)
    last_error: Mapped[str | None] = mapped_column(String(300))
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    created_at: Mapped[datetime] = _ts()
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class DemoStoreOrder(Base):
    """Orders of the bundled Demo Store merchant, which integrates the gateway like a client."""

    __tablename__ = "demo_store_orders"
    id: Mapped[uuid.UUID] = _uuid()
    product_id: Mapped[str] = mapped_column(String(40))
    product_name: Mapped[str] = mapped_column(String(120))
    amount_paise: Mapped[int] = mapped_column(BigInteger)
    gateway_order_id: Mapped[str] = mapped_column(String(40), unique=True)
    gateway_payment_id: Mapped[str | None] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20), default="pending")  # paid / failed
    paid_via: Mapped[str | None] = mapped_column(String(20))  # verify / webhook
    customer_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = _ts()
