"""Idempotent demo data: 3 simulated banks, 15 customers, PayNova users with linked accounts and
UPI IDs, ~300 historical transactions over 60 days, merchants, pending collect requests, a
dispute, an AutoPay mandate, staff/admin logins and Demo Store gateway orders.

Run: python -m app.seed   (skips if the banks already exist)
"""

from __future__ import annotations

import asyncio
import random
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.bank.service import (
    CASH,
    SETTLEMENT,
    create_system_accounts,
    deposit,
    new_ref,
    open_account,
    system_account,
)
from app.bootstrap import ensure_platform
from app.config import get_settings
from app.db import dispose_engine, get_sessionmaker
from app.ledger.service import Leg, post
from app.logs import configure_logging, get_logger
from app.models import (
    Account,
    AccountType,
    Bank,
    BankCustomer,
    CollectRequest,
    DebitCard,
    Dispute,
    LinkedAccount,
    Mandate,
    MerchantKey,
    Notification,
    PspUser,
    Role,
    StaffUser,
    Transaction,
    TxnEvent,
    TxnStatus,
    TxnType,
    Vpa,
    WebhookEndpoint,
    utcnow,
)
from app.security import hash_secret

log = get_logger("paynova.seed")

BANKS = [
    ("AURB", "Aurora Bank", "Aurora", "aurora", "Banking that shines a little brighter"),
    ("MERB", "Meridian Bank", "Meridian", "meridian", "Steady at every point of your day"),
    ("KAVB", "Kaveri Co-operative Bank", "Kaveri", "kaveri", "Rooted in community since 1962"),
]
CUSTOMER_PASSWORD = "Demo@1234"
DEMO_PIN = "1234"


@dataclass
class C:
    name: str
    mobile: str
    banks: list[str]
    handle: str | None = None  # PayNova UPI ID (None -> bank-only customer)
    merchant: str | None = None
    acct_type: AccountType = AccountType.savings
    opening: int = 0


CUSTOMERS = [
    C("Riya Sharma", "9876500001", ["AURB", "MERB"], "riya", opening=1_25_000_00),
    C("Arjun Mehta", "9876500002", ["MERB"], "arjun", opening=90_000_00),
    C("Kabir Rao", "9876500003", ["KAVB"], "kabir", opening=60_000_00),
    C("Meera Iyer", "9876500004", ["AURB"], "meera", opening=80_000_00),
    C("Dev Patel", "9876500005", ["KAVB", "AURB"], "dev", opening=70_000_00),
    C("Ananya Gupta", "9876500006", ["MERB"], "ananya", opening=55_000_00),
    C(
        "Nimbu Brew Cafe",
        "9876500010",
        ["MERB"],
        "nimbubrew",
        merchant="food",
        acct_type=AccountType.current,
        opening=40_000_00,
    ),
    C(
        "Nova Demo Store",
        "6000000002",
        ["MERB"],
        "demostore",
        merchant="shopping",
        acct_type=AccountType.current,
        opening=10_000_00,
    ),
    C("Sanjay Kulkarni", "9876500011", ["AURB"], opening=2_00_000_00),
    C("Fatima Sheikh", "9876500012", ["MERB"], opening=1_10_000_00),
    C("Rohan Das", "9876500013", ["KAVB"], opening=45_000_00),
    C("Lakshmi Nair", "9876500014", ["KAVB"], opening=1_50_000_00),
    C("Vikram Singh", "9876500015", ["AURB"], opening=95_000_00),
    # Has bank accounts but no PayNova profile yet: use for the onboarding walkthrough.
    C("Neha Verma", "9876500020", ["AURB", "KAVB"], opening=75_000_00),
    C("Pooja Reddy", "9876500021", ["MERB"], opening=65_000_00),
]
STAFF = [
    ("staff.aurora@paynova.demo", "Asha Menon", "AURB"),
    ("staff.meridian@paynova.demo", "Imran Qureshi", "MERB"),
    ("staff.kaveri@paynova.demo", "Gopal Krishnan", "KAVB"),
]
STAFF_PASSWORD = "Staff@1234"
ADMIN_EMAIL, ADMIN_PASSWORD = "ops@paynova.demo", "Admin@1234"
NOTES = {
    "food": ["Lunch", "Chai and snacks", "Dinner at cafe", "Pizza night", "Biryani"],
    "groceries": ["Groceries", "Vegetables", "Milk and fruits", "Kirana store"],
    "travel": ["Cab fare", "Metro recharge", "Auto ride", "Train tickets", "Fuel"],
    "bills": ["Rent share", "Electricity bill", "Broadband bill", "Mobile recharge"],
    "entertainment": ["Movie tickets", "Concert tickets", "Game night"],
    "shopping": ["Gift", "Shoes", "Clothes shopping"],
    "transfer": ["Thanks!", "Returning money", "Trip share", "For the weekend"],
}


async def seed(session: AsyncSession) -> bool:
    if await session.scalar(select(Bank.id).where(Bank.code == "AURB")):
        log.info("seed_skipped_already_present")
        return False
    rng = random.Random(42)
    await ensure_platform(session)
    banks: dict[str, Bank] = {}
    for code, name, short, theme, tagline in BANKS:
        b = Bank(
            code=code, name=name, short_name=short, ifsc_prefix=code, theme=theme, tagline=tagline
        )
        session.add(b)
        await session.flush()
        await create_system_accounts(session, b, [SETTLEMENT, CASH])
        banks[code] = b

    pw = hash_secret(CUSTOMER_PASSWORD)
    pin_hash = hash_secret(DEMO_PIN)
    start = utcnow() - timedelta(days=62)
    counters = dict.fromkeys(banks, 100000)
    accounts_by_user: dict[str, list[Account]] = {}
    users: dict[str, PspUser] = {}
    opening_seq = 0  # distinct timestamps keep the bank cash account's statement order exact
    for c in CUSTOMERS:
        user_accounts: list[Account] = []
        for i, code in enumerate(c.banks):
            counters[code] += 1
            cust = BankCustomer(
                bank_id=banks[code].id,
                customer_ref=f"{code}{counters[code]}",
                full_name=c.name,
                mobile=c.mobile,
                email=f"{c.name.split()[0].lower()}@example.com",
                password_hash=pw,
                created_at=start,
            )
            session.add(cust)
            await session.flush()
            await session.refresh(cust)
            acct = await open_account(
                session,
                banks[code],
                cust,
                c.acct_type if i == 0 else AccountType.savings,
                branch=f"{rng.randint(100, 999):03d}{rng.randint(100, 999):03d}",
            )
            acct.created_at = start
            session.add(
                DebitCard(
                    account_id=acct.id,
                    last6=f"{rng.randint(0, 999999):06d}",
                    expiry=f"{rng.randint(1, 12):02d}/{rng.randint(28, 31)}",
                )
            )
            await session.flush()
            await session.refresh(acct)
            amount = c.opening if i == 0 else c.opening // 3
            opening_seq += 1
            await deposit(
                session, acct, amount, "Opening balance", at=start + timedelta(seconds=opening_seq)
            )
            user_accounts.append(acct)
        if c.handle:
            user = PspUser(
                mobile=c.mobile,
                full_name=c.name,
                device_id=f"seed-device-{c.mobile}",
                device_bound_at=start,
                is_merchant=c.merchant is not None,
                merchant_category=c.merchant,
                created_at=start,
            )
            session.add(user)
            await session.flush()
            session.add(
                Vpa(handle=f"{c.mobile}@paynova", user_id=user.id, is_mobile=True, created_at=start)
            )
            session.add(
                Vpa(
                    handle=f"{c.handle}@paynova", user_id=user.id, is_primary=True, created_at=start
                )
            )
            for i, acct in enumerate(user_accounts):
                session.add(
                    LinkedAccount(
                        user_id=user.id,
                        account_id=acct.id,
                        is_primary=i == 0,
                        pin_hash=pin_hash,
                        pin_set_at=start,
                        created_at=start,
                    )
                )
            from app.psp.service import ensure_wallet

            await ensure_wallet(session, user)
            users[c.handle] = user
        accounts_by_user[c.name] = user_accounts
    await session.flush()

    for email, name, code in STAFF:
        session.add(
            StaffUser(
                email=email,
                full_name=name,
                password_hash=hash_secret(STAFF_PASSWORD),
                role=Role.bank_staff,
                bank_id=banks[code].id,
            )
        )
    session.add(
        StaffUser(
            email=ADMIN_EMAIL,
            full_name="Platform Ops",
            password_hash=hash_secret(ADMIN_PASSWORD),
            role=Role.platform_admin,
        )
    )

    # Merchant gateway keys + Demo Store webhook pointing at the API itself.
    s = get_settings()
    store = users["demostore"]
    session.add(MerchantKey(merchant_user_id=store.id, key_id="pn_test_demostore0001"))
    session.add(MerchantKey(merchant_user_id=users["nimbubrew"].id, key_id="pn_test_nimbubrew0001"))
    session.add(
        WebhookEndpoint(
            merchant_user_id=store.id,
            url=f"{s.self_base_url}/api/demo-store/webhook",
            secret="whsec_demo_store_local_only",
            events=[],
        )
    )
    await session.commit()

    # ---------------------------------------------------------- 300 historical transactions
    handles = [h for h in users if h != "demostore"]
    people = [h for h in handles if h != "nimbubrew"]
    settlement = {
        code: await system_account(session, b.id, SETTLEMENT) for code, b in banks.items()
    }
    # Statements display lines by date and each line stores its running balance, so backdated
    # history must be posted in chronological order: sort the UPI timestamps and interleave the
    # bank transfers (below) at their own dates.
    history_times = sorted(
        start + timedelta(days=2, minutes=rng.randint(0, 59 * 24 * 60)) for _ in range(300)
    )
    transfer_times = [
        start + timedelta(days=3 + i * 4, hours=rng.randint(9, 18)) for i in range(12)
    ]
    for n, at in enumerate(history_times):
        while transfer_times and transfer_times[0] <= at:
            await _seed_bank_transfer(
                session,
                rng,
                accounts_by_user,
                settlement,
                transfer_times.pop(0),
                11 - len(transfer_times),
            )
        payer_h = rng.choice(people)
        payee_h = (
            "nimbubrew" if rng.random() < 0.25 else rng.choice([h for h in handles if h != payer_h])
        )
        payer, payee = users[payer_h], users[payee_h]
        p_acct = accounts_by_user[payer.full_name or ""][0]
        q_acct = accounts_by_user[payee.full_name or ""][0]
        category = "food" if payee_h == "nimbubrew" else rng.choice(list(NOTES))
        note = rng.choice(NOTES[category])
        amount = (
            rng.choice(
                [49, 99, 120, 150, 199, 250, 300, 450, 499, 650, 800, 1200, 1500, 2400, 3500]
            )
            * 100
        )
        roll = rng.random()
        status = TxnStatus.success
        code_, reason = None, None
        if roll < 0.04:
            status, code_, reason = (
                TxnStatus.failed,
                "U30",
                "Payer account does not have enough balance for this payment",
            )
        elif roll < 0.06:
            status, code_, reason = (
                TxnStatus.failed,
                "ZA",
                "Too many payments in a short time; please wait a moment",
            )
        elif roll < 0.075:
            status, code_, reason = (
                TxnStatus.reversed,
                "U12",
                "Payee bank could not credit the amount; payment was reversed",
            )
        elif roll < 0.085:
            status, code_, reason = (
                TxnStatus.failed,
                "Z7",
                "Daily transaction limit for this account has been reached",
            )
        if status in (TxnStatus.success, TxnStatus.reversed) and p_acct.balance_paise < amount:
            status, code_, reason = (
                TxnStatus.failed,
                "U30",
                "Payer account does not have enough balance for this payment",
            )
        latency = rng.randint(140, 520) if status == TxnStatus.success else rng.randint(300, 1800)
        if rng.random() < 0.05:
            latency += rng.randint(800, 2500)
        txn = Transaction(
            utr=new_ref(),
            rrn=new_ref(),
            txn_type=TxnType.collect if rng.random() < 0.1 else TxnType.pay,
            channel="upi",
            status=status,
            amount_paise=amount,
            note=note,
            category=category,
            initiator_user_id=payer.id,
            payer_user_id=payer.id,
            payee_user_id=payee.id,
            payer_vpa=f"{payer_h}@paynova",
            payee_vpa=f"{payee_h}@paynova",
            payer_name=payer.full_name,
            payee_name=payee.full_name,
            payer_account_id=p_acct.id,
            payee_account_id=q_acct.id,
            payer_bank_code=p_acct.bank.code,
            payee_bank_code=q_acct.bank.code,
            failure_code=code_,
            failure_reason=reason,
            latency_ms=latency,
            created_at=at,
            updated_at=at,
            completed_at=at + timedelta(milliseconds=latency),
            risk_score=rng.choice([0, 0, 20, 20, 40]),
        )
        session.add(txn)
        await session.flush()
        session.add(
            TxnEvent(
                txn_id=txn.id, status="INITIATED", detail="Request received via UPI", created_at=at
            )
        )
        if status in (TxnStatus.success, TxnStatus.reversed):
            await post(
                session,
                [Leg(p_acct.id, -amount), Leg(settlement[p_acct.bank.code].id, amount)],
                kind="debit_leg",
                narration=f"UPI / To / {payee.full_name} / UTR {txn.utr} / {note}",
                txn_id=txn.id,
                at=at + timedelta(milliseconds=latency // 3),
            )
            session.add(
                TxnEvent(
                    txn_id=txn.id,
                    status="DEBITED",
                    detail=f"Debited by {p_acct.bank.code} bank",
                    created_at=at + timedelta(milliseconds=latency // 3),
                )
            )
        if status == TxnStatus.success:
            await post(
                session,
                [Leg(settlement[q_acct.bank.code].id, -amount), Leg(q_acct.id, amount)],
                kind="credit_leg",
                narration=f"UPI / From / {payer.full_name} / UTR {txn.utr} / {note}",
                txn_id=txn.id,
                at=at + timedelta(milliseconds=latency * 2 // 3),
            )
            session.add(
                TxnEvent(
                    txn_id=txn.id,
                    status="CREDITED",
                    detail=f"Credited by {q_acct.bank.code} bank",
                    created_at=at + timedelta(milliseconds=latency * 2 // 3),
                )
            )
            session.add(
                TxnEvent(
                    txn_id=txn.id,
                    status="SUCCESS",
                    detail="Payment successful",
                    created_at=at + timedelta(milliseconds=latency),
                )
            )
        elif status == TxnStatus.reversed:
            await post(
                session,
                [Leg(settlement[p_acct.bank.code].id, -amount), Leg(p_acct.id, amount)],
                kind="reversal",
                narration=f"Reversal PAY UTR {txn.utr}",
                txn_id=txn.id,
                at=at + timedelta(milliseconds=latency),
            )
            session.add(
                TxnEvent(
                    txn_id=txn.id,
                    status="REVERSED",
                    detail="Debit reversed to payer account",
                    created_at=at + timedelta(milliseconds=latency),
                )
            )
        else:
            session.add(
                TxnEvent(
                    txn_id=txn.id,
                    status="FAILED",
                    detail=f"{code_}: {reason}",
                    created_at=at + timedelta(milliseconds=latency),
                )
            )
        if n % 50 == 0:
            await session.flush()

    # Bank transfers dated after the last UPI payment.
    while transfer_times:
        await _seed_bank_transfer(
            session,
            rng,
            accounts_by_user,
            settlement,
            transfer_times.pop(0),
            11 - len(transfer_times),
        )
    await session.commit()

    # ---------------------------------------------------------- collect requests, dispute, mandate
    riya, arjun, meera, kabir = users["riya"], users["arjun"], users["meera"], users["kabir"]
    now = utcnow()
    for req, amount, note in [(arjun, 45000, "Movie tickets"), (meera, 72000, "Dinner split")]:
        session.add(
            CollectRequest(
                requester_user_id=req.id,
                requester_vpa=f"{req.full_name.split()[0].lower()}@paynova",  # type: ignore[union-attr]
                requester_name=req.full_name,
                payer_user_id=riya.id,
                payer_vpa="riya@paynova",
                payer_name="Riya Sharma",
                amount_paise=amount,
                note=note,
                expires_at=now + timedelta(days=2),
            )
        )
    session.add(
        CollectRequest(
            requester_user_id=riya.id,
            requester_vpa="riya@paynova",
            requester_name="Riya Sharma",
            payer_user_id=kabir.id,
            payer_vpa="kabir@paynova",
            payer_name="Kabir Rao",
            amount_paise=30000,
            note="Cab share",
            expires_at=now + timedelta(days=1),
        )
    )
    disputed = await session.scalar(
        select(Transaction)
        .where(
            Transaction.payer_user_id == riya.id,
            Transaction.status == TxnStatus.success,
            Transaction.payee_user_id == kabir.id,
        )
        .order_by(Transaction.created_at.desc())
        .limit(1)
    )
    if disputed is None:
        disputed = await session.scalar(
            select(Transaction)
            .where(Transaction.payer_user_id == riya.id, Transaction.status == TxnStatus.success)
            .limit(1)
        )
    if disputed is not None:
        session.add(
            Dispute(
                txn_id=disputed.id,
                user_id=riya.id,
                reason="not_received",
                description="Payee says the money never arrived.",
            )
        )
    riya_primary = await session.scalar(
        select(LinkedAccount).where(
            LinkedAccount.user_id == riya.id, LinkedAccount.is_primary.is_(True)
        )
    )
    assert riya_primary is not None
    session.add(
        Mandate(
            user_id=riya.id,
            linked_account_id=riya_primary.id,
            payee_vpa="nimbubrew@paynova",
            payee_name="Nimbu Brew Cafe",
            amount_paise=49900,
            frequency="monthly",
            note="Coffee subscription",
            next_run_at=now + timedelta(days=9),
            runs=1,
            last_status="SUCCESS",
        )
    )
    session.add(
        Notification(
            user_id=riya.id,
            kind="collect_request",
            title="Arjun Mehta requested Rs 450.00",
            body="Movie tickets",
            link="/app/requests",
        )
    )
    session.add(
        Notification(
            user_id=riya.id,
            kind="info",
            title="Welcome to PayNova",
            body="This is a demo - no real money moves.",
            link="/app",
        )
    )
    await session.commit()

    # ---------------------------------------------------------- Demo Store gateway history
    from app.gateway import service as gw

    for i, (product, method) in enumerate(
        [
            ("kaveri-mug", "card"),
            ("nova-notebook", "upi_collect"),
            ("aurora-lamp", "netbanking"),
            ("meridian-tote", "card"),
        ]
    ):
        from app.routers.demo_store import PRODUCTS

        order, _ = await gw.create_order(
            session,
            store,
            amount_paise=int(PRODUCTS[product]["price_paise"]),  # type: ignore[call-overload]
            receipt=f"store-{product}",
            notes={"product": PRODUCTS[product]["name"]},
            key_id="pn_test_demostore0001",
        )
        if method == "netbanking":
            p = await gw.start_payment(
                session,
                order,
                gw.PayParams(method="netbanking", bank_code="AURB", simulate="success"),
            )
        elif method == "card":
            p = await gw.start_payment(
                session,
                order,
                gw.PayParams(
                    method="card",
                    card_number="4111111111111111",
                    card_expiry="12/30",
                    card_cvv="123",
                    simulate="success" if i else "failure",
                ),
            )
        else:
            p = await gw.start_payment(
                session, order, gw.PayParams(method="upi_collect", vpa="success@paynova")
            )
        from app.models import DemoStoreOrder

        session.add(
            DemoStoreOrder(
                product_id=product,
                product_name=str(PRODUCTS[product]["name"]),
                amount_paise=order.amount_paise,
                gateway_order_id=order.public_id,
                gateway_payment_id=p.public_id,
                status="paid" if p.status == "captured" else "failed",
                paid_via="verify" if p.status == "captured" else None,
            )
        )
        await session.commit()
    log.info("seed_complete", users=len(users), customers=len(CUSTOMERS))
    return True


async def _seed_bank_transfer(
    session: AsyncSession,
    rng: random.Random,
    accounts_by_user: dict[str, list[Account]],
    settlement: dict[str, Account],
    at: datetime,
    i: int,
) -> None:
    """One NEFT/IMPS transfer between bank-only customers, posted at its historical date."""
    a_name, b_name = rng.sample(
        ["Sanjay Kulkarni", "Fatima Sheikh", "Rohan Das", "Lakshmi Nair", "Vikram Singh"], 2
    )
    a, b2 = accounts_by_user[a_name][0], accounts_by_user[b_name][0]
    amount = rng.choice([2500, 5000, 7500, 12000, 20000]) * 100
    mode = TxnType.neft if i % 2 else TxnType.imps
    txn = Transaction(
        utr=new_ref(),
        rrn=new_ref(),
        txn_type=mode,
        channel="netbanking",
        status=TxnStatus.success,
        amount_paise=amount,
        note=f"{mode.value} transfer",
        category="transfer",
        payer_name=a_name,
        payee_name=b_name,
        payer_account_id=a.id,
        payee_account_id=b2.id,
        payer_bank_code=a.bank.code,
        payee_bank_code=b2.bank.code,
        latency_ms=rng.randint(200, 900),
        created_at=at,
        updated_at=at,
        completed_at=at,
    )
    session.add(txn)
    await session.flush()
    await post(
        session,
        [Leg(a.id, -amount), Leg(settlement[a.bank.code].id, amount)],
        kind="debit_leg",
        narration=f"{mode.value} / To / {b_name} / UTR {txn.utr}",
        txn_id=txn.id,
        at=at,
    )
    await post(
        session,
        [Leg(settlement[b2.bank.code].id, -amount), Leg(b2.id, amount)],
        kind="credit_leg",
        narration=f"{mode.value} / From / {a_name} / UTR {txn.utr}",
        txn_id=txn.id,
        at=at + timedelta(seconds=1),
    )
    session.add(
        TxnEvent(txn_id=txn.id, status="SUCCESS", detail=f"{mode.value} settled", created_at=at)
    )


async def main() -> None:
    s = get_settings()
    configure_logging(s.log_level, s.log_json)
    async with get_sessionmaker()() as session:
        await seed(session)
    await dispose_engine()


if __name__ == "__main__":
    asyncio.run(main())
