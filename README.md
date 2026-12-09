# PayNova — UPI-style payments, simulated end to end

**Live demo:** [paynova-upi.vercel.app](https://paynova-upi.vercel.app) · API: [paynova-api.onrender.com/docs](https://paynova-api.onrender.com/docs)

> **Demo — simulated money only.** PayNova is a portfolio project. Its banks are fictional, its
> IFSC codes are made up, and every rupee moves on an internal ledger. Nothing here touches
> NPCI, a real bank or a real payment network.

PayNova models the whole UPI ecosystem as one deployable service:

- a **consumer payments app** (the PSP app): mobile OTP sign-in, device binding, UPI IDs,
  account discovery, UPI PIN set via debit card and OTP, pay, collect, QR, AutoPay;
- an **NPCI-like switch**: VPA registry, routing, a transaction state machine, automatic
  reversals, idempotency, and a UTR/RRN for every transaction;
- **three simulated banks**, each with its own net-banking portal, statements, NEFT/IMPS, cards
  and a staff console;
- a **strict double-entry ledger** underneath it all;
- **PayNova Checkout**, a sandbox payment gateway with a Razorpay-style API (orders, payments,
  signatures, webhooks, refunds), plus a Demo Store merchant that uses it end to end.

![PayNova app home](docs/screenshots/app-home.png)

## Contents

- [Live demo](#live-demo)
- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Running locally](#running-locally)
- [Demo account](#demo-account)
- [Environment variables](#environment-variables)
- [API](#api)
- [Testing](#testing)
- [Deployment (Neon + Render + Vercel)](#deployment-neon--render--vercel)
- [Key engineering decisions](#key-engineering-decisions)
- [Screenshots](#screenshots)
- [What is simulated](#what-is-simulated)

## Live demo

| | |
|---|---|
| **App** | [paynova-upi.vercel.app](https://paynova-upi.vercel.app) |
| **API docs** | [paynova-api.onrender.com/docs](https://paynova-api.onrender.com/docs) |
| **Health** | [paynova-api.onrender.com/health](https://paynova-api.onrender.com/health) |
| **Demo login** | See [Demo account](#demo-account) |

> Free tier: the API sleeps after 15 minutes idle, so the first request takes about a minute. Open the health link first. All money is simulated.

## Features

**PayNova app** (`/app`, a mobile-first PWA)
- Sign in with mobile number and OTP (OTP is simulated: it is fixed to `123456` in demo mode, shown as a toast and also delivered as an SMS to the demo phone). The device is bound to the account, and a new device starts a 24-hour cooling limit.
- `mobile@paynova` is created automatically. You can add custom UPI IDs (availability is checked live), choose a primary one, or disable one.
- Account discovery works like real UPI: pick a bank and it lists the accounts registered to your mobile number. Link one or several and choose a primary.
- UPI PIN (4 or 6 digits, hashed with argon2): set it with the last 6 digits and expiry of your debit card plus an OTP; change it or reset it later. Three wrong attempts lock the PIN for 24 hours.
- Pay a UPI ID, a mobile number or an account number + IFSC. The payee's registered name is verified before you pay, and a rule-based risk score raises warnings. You can also scan a QR code (camera via jsQR, or upload an image) or paste a `upi://pay` link. Payment goes through an accessible keyboard PIN pad (animated dots, shake on a wrong PIN), then a processing screen where a coin travels *Your bank → PayNova switch → Payee bank*, driven by the transaction's real status timeline, and ends on an animated result: a drawn checkmark with ripple and confetti plus an amount count-up, a shaking red cross with the decline reason, or an amber "reversed" mark.
- Collect requests: approve with your PIN or decline. Requests expire, and the scheduler sweeps expired ones. Split bill creates one collect request per person.
- My QR: the standard `upi://pay?pa=..&pn=..&am=..&cu=INR&tn=..` intent, as a downloadable PNG, with an optional fixed amount for merchant/counter QR codes and an "Open in UPI app" button on touch devices.
- Check balance (PIN required). History has search and filters; each transaction has a status timeline, a printable receipt and a "raise dispute" option.
- AutoPay mandates, run by the in-process scheduler with per-run idempotency.
- PayNova Balance: a small wallet for PIN-less payments up to ₹2,000, topped up through the gateway ("Add money").
- Limits and safety: per-transaction, daily amount and daily count limits, the new-device limit, a velocity check, a blocked-payee list, and a realtime notification centre over SSE.
- Spend insights: ask questions like "How much did I spend on food last month?" The facts come from SQL over *your* transactions only, and a pluggable LLM phrases them. The default provider is offline and deterministic.
- **Demo phone and SMS alerts**: OTPs, bank debit/credit/reversal alerts, collect requests and checkout receipts arrive as SMS. New messages slide in as a phone-style notification inside the app, and `/app/sms` (or the public `/phone` page) shows them in a phone mockup threaded by sender (`AURB-ALERT`, `PAYNVA`, …). See [SMS notifications](#sms-notifications).
- Dark/light mode, ARIA labels everywhere, shimmer skeletons, empty and error states, and `prefers-reduced-motion` respected (animations become instant).

**Bank net-banking** (`/bank/AURB`, `/bank/MERB`, `/bank/KAVB`, each with its own theme)
- Customer ID + password login with OTP second factor and lockout.
- Dashboard and statements with a date range, CSV export and print-to-PDF. UPI credits from PayNova show their UTR.
- Beneficiaries with a simulated cooling period (₹10,000 cap while cooling), and NEFT/IMPS transfers to any simulated bank.
- Debit cards (block/unblock, ATM/POS limits, online toggle), a cheque-book request stub, profile and password change.
- UPI section: see which UPI apps and IDs are linked to each account, or disable UPI on an account.
- Netbanking approval page for gateway payments.

**Staff console** (`/staff`, role-based) and **ops dashboard** (`/ops`, platform admin)
- Bank staff see only their own bank: customers, freeze/unfreeze, cash deposits (to fund demo accounts), opening new customers, switch transactions and reversals, the dispute queue (refund by chargeback, falling back to the bank's funds) and the audit log.
- Ops shows volume, value, success rate, failure reasons, p95/p50 latency, top banks, by type and by hour (Recharts). It also shows ledger health (invariants and settlement positions), merchant API keys and a "run scheduler now" button.

**PayNova Checkout sandbox** (`/checkout/{order}`, `/merchant`, `/docs/gateway`, `/store`)
- Merchant REST API with HTTP Basic `key_id:key_secret`. It has idempotent order creation, payments, full and partial refunds (they can never exceed the captured amount) and settlements.
- Hosted checkout with four methods:
  - **UPI ID**: a real collect request to the payer's PayNova app.
  - **UPI QR**: scan in the PayNova app; the order id travels as `tr=`.
  - **Card**: test cards with an OTP step.
  - **Netbanking**: approved inside the chosen bank's portal.

  Every method also has "simulate success / failure / timeout" controls.
- HMAC-SHA256 payment signatures (`order_id|payment_id`), signed webhooks (`X-PayNova-Signature`) with exponential-backoff retries and a delivery log, and a merchant console for keys, webhooks, orders, payments, refunds and settlements.
- The Demo Store integrates the gateway exactly like an external merchant would. Its server creates the order with its own key, verifies the signature and consumes webhooks.

## Architecture

A walkthrough of components, data model, request flow and deployment is in [WORKFLOW.md](WORKFLOW.md).

One FastAPI service with clear module boundaries (so it fits a single free instance), one
Postgres database, and a Next.js frontend.

```mermaid
flowchart LR
  subgraph Frontend["Next.js 15 (Vercel)"]
    APP["PayNova app /app"]
    BANKUI["Bank portals /bank/:code"]
    STAFF["Staff & ops /staff /ops"]
    CHK["Checkout, store, merchant"]
  end
  subgraph API["FastAPI service (Render)"]
    PSP["psp-app<br/>onboarding, UPI IDs, PIN, limits, risk"]
    SW["switch<br/>VPA registry, routing, saga, idempotency"]
    RAIL["PaymentRail interface<br/>SimulatedRail (default)"]
    BANK["bank-core<br/>customers, accounts, cards, beneficiaries"]
    LED["ledger<br/>double-entry journal"]
    GW["gateway<br/>orders, payments, refunds, webhooks"]
    SCH["in-process scheduler<br/>collect expiry, AutoPay, webhook retries"]
  end
  DB[("PostgreSQL 16")]
  APP --> PSP --> SW
  BANKUI --> BANK
  CHK --> GW --> SW
  STAFF --> BANK
  SW --> RAIL --> LED
  BANK --> LED
  LED --> DB
  SCH --> SW
  GW -. "signed webhooks" .-> MERCHANT["Merchant server<br/>(Demo Store)"]
```

### Payment sequence

```mermaid
sequenceDiagram
  autonumber
  participant U as PayNova app
  participant P as psp-app
  participant S as Switch
  participant A as Payer bank (Aurora)
  participant B as Payee bank (Meridian)
  U->>P: POST /api/psp/payments (Idempotency-Key, UPI PIN)
  P->>P: verify PIN (argon2, lockout) · resolve VPA · risk score
  P->>S: PaymentRequest
  S->>S: INITIATED + idempotency key (one DB transaction)
  S->>A: debit leg: lock payer FOR UPDATE, limits, post journal
  A-->>S: DEBITED
  S->>B: credit leg: lock payee, post journal
  alt credit succeeds
    B-->>S: CREDITED
    S-->>P: SUCCESS (UTR)
  else payee frozen / UPI disabled
    B-->>S: reject
    S->>A: reversal: return debit to payer
    S-->>P: REVERSED (U12)
  end
  S-->>U: notifications to payer + payee (SSE)
```

Money path in the ledger: `payer → payer-bank SETTLEMENT → payee-bank SETTLEMENT → payee`. The
net SETTLEMENT positions are what a real network would settle between banks in batches. The ops
dashboard shows them live.

### Module layout

```
backend/app
├── ledger/service.py      double-entry posting, row locks, invariant checks
├── bank/service.py        bank-core: accounts, deposits, statements
├── switch/service.py      saga: INITIATED → DEBITED → CREDITED → SUCCESS | FAILED | REVERSED
├── rails/                 PaymentRail + VerificationProvider interfaces, simulated impls, UPI intent
├── psp/service.py         onboarding, VPAs, linking, UPI PIN, risk, pay, collect, mandates, disputes
├── gateway/               PayNova Checkout (service.py), Razorpay adapter, wallet top-up
├── insights/service.py    spend facts + pluggable LLM (fake / OpenAI-compatible)
├── notify/                SMS: pluggable provider (demo inbox / Twilio) + alert templates
├── routers/               psp, bank, staff+ops, gateway, demo_store, sms, auth, health
├── scheduler.py           in-process jobs (multi-instance safe)
└── seed.py                idempotent demo data
frontend/src/app
├── app/…                  PayNova app      ├── bank/[bankCode]/…   net-banking
├── staff/… ops/           consoles         ├── checkout/ store/ merchant/ docs/gateway
```

## Tech stack

| Layer | Choice |
|---|---|
| API | Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 (async, asyncpg), Alembic |
| Database | PostgreSQL 16 (CHECK constraints, deferred constraint trigger, row locks) |
| Auth & security | argon2 (passwords, PINs, OTPs), JWT access + rotating refresh tokens with reuse detection, RBAC, rate limiting, secure headers, audit log |
| Realtime | Server-sent events with short-lived tickets; in-memory broker or Redis pub/sub |
| Optional | Redis (rate limits / pub-sub across replicas), Razorpay test/live adapter, OpenAI-compatible LLM, Twilio SMS |
| Frontend | Next.js 15 App Router, TypeScript, Tailwind CSS v4, shadcn-style components, Motion (animations), Plus Jakarta Sans, TanStack Query, Zustand, Recharts, qrcode + jsQR, PWA manifest |
| Tests | pytest + real Postgres (144 tests, 98% coverage), Vitest + Testing Library, Playwright |
| Ops | Docker, docker compose, GitHub Actions (ubuntu-24.04), structured JSON logs |

## Running locally

Requirements: Docker Desktop. For development without Docker, also Python 3.12 with
[uv](https://docs.astral.sh/uv/) and Node 24.

```bash
docker compose up -d --build --wait    # postgres + backend + frontend; migrations and seed run on start
open http://localhost:21100            # landing page with every entry point
```

| Service | URL |
|---|---|
| Frontend | http://localhost:21100 |
| API + OpenAPI docs | http://localhost:21101/docs |
| Postgres | localhost:21110 (`paynova` / `paynova`) |
| Redis (optional, `--profile redis`) | localhost:21111 |

Development without containers (Postgres from compose):

```bash
docker compose up -d postgres
cd backend && uv sync && uv run alembic upgrade head && uv run python -m app.seed
uv run uvicorn app.main:app --port 21101 --reload
cd ../frontend && npm ci && NEXT_PUBLIC_API_URL=http://localhost:21101 npm run dev
```

## Demo account

The sign-in pages do not display any demo logins; use the seeded accounts below (all money is simulated). The staff, ops and net-banking logins were re-checked against the live API.

| Where | Login | Notes |
|---|---|---|
| PayNova app | mobile `9876500001` (Riya), OTP `123456`, UPI PIN `1234` | Two linked banks, history, pending requests, a dispute, an AutoPay mandate |
| PayNova app (others) | `9876500002` Arjun, `9876500003` Kabir, `9876500004` Meera, `9876500005` Dev, `9876500006` Ananya | Same OTP and PIN |
| Fresh onboarding | mobile `9876500020` (Neha) | Has Aurora and Kaveri accounts but no PayNova profile. Get her card details from the staff console, or open a new customer there |
| Aurora / Meridian / Kaveri net-banking | `AURB100001` / `MERB100001` / `KAVB100001`, password `Demo@1234`, OTP `123456` | Customer IDs run upwards (`AURB100002`, …) |
| Bank staff | `staff.aurora@paynova.demo`, `staff.meridian@paynova.demo`, `staff.kaveri@paynova.demo` / `Staff@1234` | Scoped to their own bank |
| Platform ops | `ops@paynova.demo` / `Admin@1234` | Ops dashboard and all banks |
| Merchant console | mobile `6000000002` (Nova Demo Store), OTP `123456` | Keys, webhooks, orders, refunds |
| Checkout sandbox | UPI `success@paynova` / `failure@paynova` / `timeout@paynova`; cards `4111 1111 1111 1111` (OTP `123456`), `4000 0000 0000 0002` (declined), `4000 0000 0000 0119` (timeout) | Any expiry in the future, any CVV |

## Environment variables

Backend (see `backend/app/config.py`; `.env.example` has placeholders):

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | local compose DB | `postgres://` and `postgresql://` URLs from Neon/Render are normalised; `sslmode` is handled |
| `ENVIRONMENT` | `development` | `production` enforces a strong `JWT_SECRET`, `GATEWAY_MASTER_SECRET` and no `*` CORS |
| `JWT_SECRET` | dev value | Signs access tokens and SSE tickets |
| `CORS_ORIGINS` | `http://localhost:21100` | Comma-separated or JSON list |
| `DEMO_MODE` | `true` | Fixed OTP `123456`, echoed to the client as a dev hint |
| `SEED_ON_START` | `false` (compose: `true`) | Run the idempotent seed after migrations |
| `PORT` | `8000` | Injected by hosts like Render |
| `REDIS_URL` | empty | Optional shared rate limits and pub/sub |
| `RAIL_PROVIDER` / `VERIFICATION_PROVIDER` | `simulated` | Pluggable money movement and payee-name verification |
| `GATEWAY_PROVIDER` | `demo` | `razorpay` enables the Razorpay adapter for wallet top-ups (only when keys are set) |
| `GATEWAY_MASTER_SECRET` | dev value | Derives merchant key secrets (secrets are never stored) |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` | empty | Test or live keys; switching is env-only |
| `SELF_BASE_URL` | `http://localhost:8000` | Where the bundled Demo Store receives its webhooks |
| `SCHEDULER_ENABLED` / `SCHEDULER_INTERVAL_SECONDS` | `true` / `30` | In-process scheduler |
| `PER_TXN_LIMIT_PAISE`, `DAILY_LIMIT_PAISE`, `DAILY_TXN_COUNT_LIMIT`, `NEW_DEVICE_LIMIT_PAISE`, `VELOCITY_MAX_TXNS`, `PIN_MAX_ATTEMPTS`, `COLLECT_EXPIRY_MINUTES`, `BENEFICIARY_COOLING_MINUTES` | see config | Limits and safety rules |
| `LLM_PROVIDER` / `OPENAI_API_KEY` / `OPENAI_BASE_URL` | `fake` | Spend-insight phrasing |
| `SMS_PROVIDER` | `demo` | `demo` keeps every SMS in the in-app SMS inbox (nothing is sent); `twilio` also sends real SMS when the three `TWILIO_*` values are set, otherwise it falls back to `demo` with a warning |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_FROM_NUMBER` | empty | Twilio credentials and sender number (optional; production config is valid without them) |
| `SMS_COUNTRY_CODE` | `+91` | Prefixed to the 10-digit mobile for real SMS |
| `RATE_LIMIT_*`, `LOG_LEVEL`, `LOG_JSON` | | Operations |

Frontend: `NEXT_PUBLIC_API_URL` (build-time), e.g. `https://paynova-api.onrender.com`.

### SMS notifications

The platform texts what a real phone would receive, with original wording and fictional bank
names:

- **OTPs**: PayNova sign-in (sender `PAYNVA`), net-banking login and UPI PIN set/reset
  (`AURB-ALERT`, `MERB-ALERT`, `KAVB-ALERT`, from the account's bank) and the card OTP at
  PayNova Checkout (`PNCHKT`). In demo mode the code is still the fixed `123456`.
- **Bank alerts** from the account's bank to the holder's registered mobile: debit and credit
  for UPI payments, NEFT/IMPS, gateway UPI/netbanking payments, refunds and dispute chargebacks,
  plus a reversal alert when a payment is reversed. They are produced in one place, after the
  switch finalises a transaction.
- **Collect requests** (`PAYNVA`) to the payer, and **PayNova Checkout** payment and refund
  confirmations (`PNCHKT`) when the payer's mobile is known (PayNova app user, the optional
  `contact` field at checkout, a wallet top-up, or the netbanking customer).

SMS never blocks or breaks a payment or login: messages go out after the business commit, in
their own DB session, and every error is caught and logged. Logs carry only the kind, sender,
status and a masked number (`98xxxxxx01`), never OTPs, bodies or credentials. Each stored SMS
to a PayNova app user is also pushed over SSE as event `sms`.

**Demo inbox (default).** With `SMS_PROVIDER=demo` nothing leaves the server; messages are
stored in `sms_messages` and read back with `GET /api/sms/inbox?mobile=&limit=`:

- with a PayNova app bearer token (and `mobile` omitted or your own): all your messages,
  `scope: "own"`;
- otherwise, only while `DEMO_MODE=true`: **only OTP messages** for that number,
  `scope: "demo_otp"`. Demo OTPs are the public `123456`, so this lets a visitor see the code
  "arrive" before signing in, while debit, credit, collect and checkout messages stay private.
  With `DEMO_MODE=false` the request is refused (401 without a token, 403 for another number).

**Real SMS with Twilio.** Set `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`,
`TWILIO_AUTH_TOKEN` and `TWILIO_FROM_NUMBER`. A free Twilio trial needs no documents, but a
trial account can only text numbers verified in the Twilio console, and its messages carry a
trial prefix. Sends run in the background with a 5-second timeout; the inbox copy records
`sent` (with the Twilio message SID) or `failed` (with a short error). Production SMS to Indian
numbers requires DLT registration of the sender ID and every message template with an Indian
operator, which is why the demo provider is the default here.

## API

Interactive OpenAPI docs live at `/docs` on the API. Main groups:

| Prefix | Audience | Highlights |
|---|---|---|
| `/api/psp` | PayNova app (JWT `kind=psp`) | `auth/otp`, `auth/verify`, `me`, `vpas`, `banks/{code}/discover`, `linked-accounts` (+ `/pin/otp`, `/pin`, `/pin/change`, `/balance`), `resolve`, `payments` (Idempotency-Key), `transactions`, `collect`, `split`, `mandates`, `qr`, `insights`, `notifications` (+ SSE `stream`), `wallet/topup` |
| `/api/bank/{code}` | Bank customers (JWT bound to one bank) | `auth/login` → `auth/verify` (OTP), `me`, `accounts/{id}/statement?format=csv`, `beneficiaries`, `transfers`, `cards`, `upi`, `gateway-payments/{id}/approve` |
| `/api/staff`, `/api/ops` | Bank staff / platform admin | customers, freeze/unfreeze, deposits, transactions, disputes, audit; metrics, ledger, scheduler, merchant keys |
| `/gateway/v1` | Merchant servers (HTTP Basic) | `orders`, `orders/{id}/payments`, `payments/{id}`, `payments/{id}/refund`, `refunds/{id}`, `settlements` |
| `/api/gateway/checkout` | Hosted checkout | order view, `pay`, `payments/{id}` (status + signature), `otp`, `simulate` |
| `/api/merchant` | Merchant console | overview, keys, webhooks, deliveries (+ retry), orders, payments, refunds, settlements |
| `/api/auth` | All | `refresh` (rotation + reuse detection), `logout` |
| `/api/sms` | PayNova app (JWT) or demo visitors | `inbox?mobile=&limit=`: own messages with a token; OTP-only for any number in demo mode ([rules](#sms-notifications)) |

Errors share one shape, `{"error": {"code", "message", "details?", "request_id"}}`, and
payment rejections carry UPI-style response codes:

| Code | Meaning (PayNova wording) |
|---|---|
| `U30` | Payer account does not have enough balance |
| `ZM` / `Z6` / `ZN` | Wrong UPI PIN (attempts left) / PIN locked / PIN not set |
| `Z8` / `Z7` / `ZX` / `ZA` | Per-transaction limit / daily limit / new-device limit / too many payments in a short time |
| `ZH` | Payee address not found |
| `YE` / `XH` | Payer account frozen / UPI disabled on the account |
| `U12` | Payee bank could not credit; payment reversed |
| `B1` / `U16` | Payee blocked by you / declined by risk checks |
| `U69` / `U66` / `BC` | Collect request expired / idempotency key reused with a different body / beneficiary cooling limit |

The gateway integration guide, with signature and webhook snippets in Node and Python, is at
`/docs/gateway` in the frontend.

## Testing

```bash
docker compose up -d postgres                       # tests use the paynova_test database
cd backend && uv run ruff check . && uv run mypy app && uv run pytest --cov
cd frontend && npm run lint && npm run typecheck && npm test
docker compose up -d --build --wait && cd frontend && npx playwright test
```

- **Backend:** 144 pytest tests against real Postgres, 98% line coverage. They cover:
  - ledger invariants (every entry balances, the sum of all lines is 0, cached balances equal the journal, no negative customer balance);
  - the database trigger that rejects unbalanced commits, and append-only journal lines;
  - **20 parallel debits on one account** with exactly 10 succeeding and no overdraft;
  - concurrent duplicate idempotency keys producing one transaction, and cross transfers without deadlocks;
  - reversal when the credit leg fails, PIN lockout, every limit, collect expiry;
  - IDOR and tenant isolation (users, bank customers, bank staff, merchants), refresh-token reuse detection;
  - gateway signatures, idempotent orders, refunds that can never exceed the captured amount (including concurrent refunds), webhook signing, retries and give-up;
  - Razorpay flows against mocked HTTP, and the seed;
  - SMS: the demo and Twilio providers (mocked HTTP, failures, missing keys), the messages each flow sends, inbox isolation between users, the SSE `sms` event, and that a failing provider or database never fails a payment or OTP request.
- **Frontend:** Vitest + Testing Library tests for the PIN pad (keyboard and taps), money parsing, the UPI intent, payment results and animations (success/failure/reversed marks, the money-flow progress, processing → result hand-off), the SMS toast and demo-phone inbox, checkout logic, the merchant console, bank pages and staff pages.
- **E2E (Playwright, 6 specs):**
  - onboard → link bank → set PIN → pay a UPI ID → the recipient sees the credit → the bank statement shows the UTR;
  - collect request approved with PIN;
  - net-banking login + NEFT transfer;
  - Demo Store checkout via UPI sandbox with merchant-side signature verification;
  - Demo Store card + OTP checkout;
  - a payment sends a bank debit SMS: the notification slides in, the message is in the demo-phone thread, and an anonymous visitor to `/phone` sees only OTPs for that number.

## Deployment (Neon + Render + Vercel)

The live demo above runs exactly this setup.

1. **Database → Neon.** Create a project and copy the connection string. A plain
   `postgresql://…?sslmode=require` URL works as is: the API converts it for asyncpg and moves
   `sslmode` into connect args.
2. **API → Render** (free web service, Docker runtime, root `backend/`). The image runs
   `alembic upgrade head`, then the idempotent seed if `SEED_ON_START=true`, then uvicorn on
   `$PORT`. Set these variables:
   - `DATABASE_URL`
   - `ENVIRONMENT=production`
   - `JWT_SECRET` and `GATEWAY_MASTER_SECRET` (random, at least 32 characters)
   - `CORS_ORIGINS=https://<your-vercel-domain>`
   - `DEMO_MODE=true` (public demo: fixed OTP)
   - `SEED_ON_START=true`
   - `SELF_BASE_URL=https://<your-render-host>`
   - `LOG_JSON=true`

   No Redis or worker is needed: the scheduler runs in-process and is safe across restarts and
   multiple instances.
3. **Frontend → Vercel.** Root directory `frontend`, env `NEXT_PUBLIC_API_URL=https://<your-render-host>`.
4. Optional: to use Razorpay for wallet top-ups, set `GATEWAY_PROVIDER=razorpay` and the three
   `RAZORPAY_*` variables. Moving from test keys to live keys is an env change only. Point the
   Razorpay webhook to `https://<api>/api/gateway/razorpay/webhook`.

## Key engineering decisions

- **Strict double-entry ledger.** Every movement is one `journal_entry` whose `journal_lines` sum to zero, written in the same DB transaction as the cached `accounts.balance_paise`. Three layers enforce this:
  - the service rejects unbalanced legs;
  - a `DEFERRABLE INITIALLY DEFERRED` constraint trigger rejects any commit with an unbalanced entry;
  - a `CHECK (allow_negative OR balance_paise >= 0)` rejects overdrafts.

  Journal lines are append-only (a trigger blocks UPDATE/DELETE). Money is integer paise everywhere, and API amounts are parsed with `Decimal` (more than 0, at most 2 decimals). `check_invariants()` recomputes balances from the journal and is exposed on the ops dashboard.
- **Isolation: READ COMMITTED + explicit row locks.** Each leg locks the affected account rows with `SELECT … FOR UPDATE` in sorted id order, which is deadlock-free, and re-reads them with `populate_existing`. A test caught a lost update caused by a stale identity-map balance; that is why the re-read is there. Per-user limits and velocity checks run while the user row and payer account are locked, so 20 concurrent payments cannot all slip under a limit. SERIALIZABLE would also work but needs retry loops on every endpoint; explicit locks make the contention points visible. Trade-off: each bank's SETTLEMENT row is a hot spot. In production I would shard settlement accounts or post system legs asynchronously.
- **Payments as a saga of short transactions.** INITIATED (with the idempotency key) → DEBITED → CREDITED → SUCCESS, each committed separately so every state is durable and visible in the timeline. If the credit leg fails (frozen payee, UPI disabled), the switch posts a compensating reversal and ends in REVERSED (`U12`). Failures before the debit end in FAILED and are still recorded for the ops failure-reason chart.
- **Idempotency everywhere money moves.** A unique `(scope, key)` row is written in the same transaction as the INITIATED transaction. A concurrent duplicate hits the unique constraint and gets the original transaction back, and reusing a key with a different body returns `U66`. The same mechanism covers collect approvals (`collect:{id}`), AutoPay runs (`mandate:{id}:{run}`), gateway captures (`pay_…`), refunds and dispute chargebacks.
- **Pluggable rails and providers.** The switch only knows the `PaymentRail` interface (`debit_leg`, `credit_leg`, `reverse_debit`) and a `VerificationProvider` for payee names. `RAIL_PROVIDER=simulated` is the default, and a sponsor-bank integration would implement the same three methods. The `upi://pay` intent builder and parser are shared by My QR, the checkout and the scanner.
- **The gateway is a first-class sandbox, Razorpay is optional.**
  - PayNova Checkout mirrors a real gateway: orders, payments, `HMAC_SHA256(secret, order_id|payment_id)` signatures, signed webhooks with backoff, and refunds.
  - Key secrets are *derived* (`HMAC(master, key_id)`) rather than stored, so a database leak alone cannot forge signatures.
  - Captures and refunds are idempotent switch transactions. UPI and netbanking payments really debit the payer's simulated bank account.
  - The Razorpay adapter (create order, verify signature, webhook with signature check, idempotent credit, refund) is only active with `GATEWAY_PROVIDER=razorpay` and keys. It is tested only against mocked HTTP.
- **Auth without CSRF surface.** Bearer tokens in the `Authorization` header and no cookies, so there is nothing for CSRF to ride on; CORS is strict with `allow_credentials=False`. Access tokens are short-lived JWTs bound to an audience (`psp`, `bank` plus the bank code, `staff`). Refresh tokens are opaque, stored hashed, rotated on every use, and a reused token revokes its whole family. SSE uses a 60-second ticket, so the access token never goes in a URL.
- **PIN handling.** PINs are argon2-hashed, never logged (request logging records paths and status only) and never returned. On the client they live only in the PIN pad's local state and are cleared on submit and on unmount. The lockout is per linked account.
- **Free-tier friendly.** One process holds the API, the scheduler and an in-memory SSE broker. Redis is optional, and every scheduled job is safe on several instances (`SKIP LOCKED` plus idempotency keys).

## Screenshots

All captured with Playwright from the **live demo** at [paynova-upi.vercel.app](https://paynova-upi.vercel.app) (`WEB_URL=https://paynova-upi.vercel.app node frontend/scripts/screenshots.mjs`).

**Light and dark themes** (toggle in the header; follows the OS setting by default):

| Light | Dark |
|---|---|
| ![Landing page, light theme](docs/screenshots/theme-home-light.png) | ![Landing page, dark theme](docs/screenshots/theme-home-dark.png) |
| ![Bank staff console, light theme](docs/screenshots/theme-staff-light.png) | ![Platform ops dashboard, dark theme](docs/screenshots/theme-ops-dark.png) |

<p align="center"><img src="docs/screenshots/theme-home-mobile.png" alt="Landing page on a 390px phone" width="300"></p>


**Paying, step by step:**

| | | |
|---|---|---|
| ![Verify payee](docs/screenshots/app-pay-verify.png) | ![PIN pad](docs/screenshots/app-pin-pad.png) | ![Money moving through the network](docs/screenshots/app-payment-processing.png) |
| ![Success with confetti and the bank SMS](docs/screenshots/app-payment-celebrate.png) | ![Payment success](docs/screenshots/app-payment-success.png) | ![Status timeline](docs/screenshots/app-txn-timeline.png) |

**SMS on the demo phone:**

| | | |
|---|---|---|
| ![SMS notification](docs/screenshots/app-sms-toast.png) | ![SMS inbox](docs/screenshots/app-sms-inbox.png) | ![Bank alert thread](docs/screenshots/app-sms-thread.png) |

![Public demo phone](docs/screenshots/demo-phone.png)

**More of the app:**

| | | |
|---|---|---|
| ![History](docs/screenshots/app-history.png) | ![Requests](docs/screenshots/app-requests.png) | ![My QR](docs/screenshots/app-my-qr.png) |
| ![Insights](docs/screenshots/app-insights.png) | ![Dark mode](docs/screenshots/app-home-dark.png) | |

**Bank portal:** ![Aurora Bank dashboard](docs/screenshots/bank-dashboard.png)
![Statement with UPI UTRs](docs/screenshots/bank-statement.png)

**Checkout and Demo Store:** ![Store](docs/screenshots/store.png)
![Checkout UPI QR](docs/screenshots/checkout-upi-qr.png)
![Card OTP](docs/screenshots/checkout-card-otp.png)
![Store success](docs/screenshots/store-success.png)

**Merchant console:** ![Overview](docs/screenshots/merchant-overview.png)
![Payments](docs/screenshots/merchant-payments.png)
![Webhooks](docs/screenshots/merchant-webhooks.png)
![Gateway docs](docs/screenshots/gateway-docs.png)

**Staff and ops:** ![Customers](docs/screenshots/staff-customers.png)
![Disputes](docs/screenshots/staff-disputes.png)
![Transactions](docs/screenshots/staff-transactions.png)
![Ops dashboard](docs/screenshots/ops-dashboard.png)

## What is simulated

- **Banks, accounts and money.** The banks, IFSC codes, accounts, cards and balances are fictional, and all money lives on the internal ledger. There is no NPCI, sponsor bank or real UPI handle.
- **OTPs.** They are fixed (`123456`) and shown in the UI in demo mode. They are also "sent" as SMS to the demo inbox; real SMS goes out only when `SMS_PROVIDER=twilio` is configured (see [SMS notifications](#sms-notifications)).
- **Device binding.** It is a browser-generated device id.
- **NEFT.** It settles instantly instead of in half-hourly batches.
- **The checkout gateway.** It is a sandbox. Card payments debit a card-network clearing account, not a card issuer.
- **Razorpay.** The adapter is implemented but has not been exercised with real keys.
- **PDFs.** Receipts and statements export to PDF through the browser's print dialog.
