# How PayNova works

PayNova simulates the UPI ecosystem end to end: a consumer payments app, an NPCI-like switch,
three fictional banks, a checkout gateway and staff / ops consoles, all writing to one
double-entry ledger. No real money or real network is involved.

## Architecture overview

| Part | Tech | Where it runs |
|---|---|---|
| Frontend (`frontend/`) | Next.js 15 App Router, TypeScript, Tailwind CSS v4, TanStack Query, Zustand, Recharts, Motion, next-themes | Vercel (project `paynova`, <https://paynova-upi.vercel.app>) |
| API (`backend/`) | Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 async + asyncpg, Alembic | Render web service `paynova-api` (Docker, <https://paynova-api.onrender.com>) |
| Database | PostgreSQL 16 | Neon in production, the `postgres` service in `docker-compose.yml` locally |
| Optional | Redis (shared rate limits and pub/sub), Razorpay, Twilio, OpenAI-compatible LLM | Off by default |

The browser talks to the API directly: every call goes to `NEXT_PUBLIC_API_URL` (baked in at
build time) with a bearer token. The API is a single FastAPI process split into modules with
clear boundaries; it owns the database. A background scheduler runs inside the same process.

## Request and data flow

```mermaid
flowchart LR
  subgraph Browser["Browser (Next.js app on Vercel)"]
    UI["Pages: /app, /bank/:code, /staff, /ops,<br/>/merchant, /store, /checkout, /phone"]
    SS["Zustand session store<br/>(tokens per audience, localStorage)"]
    RQ["TanStack Query<br/>lib/api.ts fetch wrapper"]
  end
  subgraph API["FastAPI on Render"]
    MW["Middleware: request id, CORS,<br/>rate limit, security headers"]
    R["Routers: auth, psp, bank, staff/ops,<br/>gateway, demo_store, sms, health"]
    PSP["psp/service"]
    SW["switch/service<br/>saga + idempotency"]
    RAIL["rails/ SimulatedRail"]
    BANK["bank/service"]
    LED["ledger/service<br/>double-entry journal"]
    GW["gateway/ PayNova Checkout"]
    NOT["notify/ SMS + events (SSE)"]
    SCH["scheduler (in-process)"]
  end
  DB[("PostgreSQL")]
  UI --> RQ --> MW --> R
  SS -. bearer token .-> RQ
  R --> PSP --> SW --> RAIL --> LED
  R --> BANK --> LED
  R --> GW --> SW
  LED --> DB
  PSP --> NOT
  NOT -. "SSE /api/psp/notifications/stream" .-> UI
  SCH --> PSP
  SCH --> GW
  GW -. signed webhooks .-> STORE["Demo Store webhook endpoint"]
```

A UPI payment from the app:

1. `POST /api/psp/payments` with an `Idempotency-Key` header and the UPI PIN.
2. `psp/service` verifies the PIN (argon2, lockout after 3 attempts), resolves the payee VPA,
   checks limits and computes a rule-based risk score.
3. `switch/service` records the transaction as `INITIATED` together with the idempotency key,
   then runs the saga `INITIATED → DEBITED → CREDITED → SUCCESS`, or `FAILED` / `REVERSED`.
4. Each leg goes through the `PaymentRail` interface (`rails/simulated.py`), which posts
   balanced journal entries via `ledger/service` with row locks (`SELECT … FOR UPDATE`).
5. Payer and payee get in-app notifications (server-sent events) and simulated SMS alerts.

## Main components

### Backend (`backend/app`)

| Module | Responsibility |
|---|---|
| `main.py` | App factory, middleware, router registration, scheduler start/stop |
| `config.py` | All settings (pydantic-settings, read from environment / `.env`) |
| `db.py`, `models.py` | Async engine/session, SQLAlchemy models |
| `security.py`, `auth_service.py`, `deps.py` | argon2 hashing, JWT access + rotating refresh tokens, role checks |
| `ledger/` | Double-entry posting and invariant checks |
| `bank/` | Bank core: customers, accounts, deposits, statements, beneficiaries, NEFT/IMPS |
| `switch/` | VPA routing, transaction state machine, reversals, UTR/RRN |
| `rails/` | `PaymentRail` / verification interfaces, simulated implementation, UPI intent builder |
| `psp/` | App onboarding, device binding, VPAs, account linking, UPI PIN, pay, collect, mandates, disputes, risk |
| `gateway/` | PayNova Checkout (orders, payments, signatures, refunds, webhooks), Razorpay adapter, wallet top-up |
| `insights/` | Spend facts and a pluggable LLM (`fake` or OpenAI-compatible) for phrasing |
| `notify/` | SMS provider (demo inbox or Twilio) and alert templates |
| `events.py` | In-memory or Redis pub/sub broker behind the SSE stream |
| `scheduler.py` | Every `SCHEDULER_INTERVAL_SECONDS`: expire collect requests, run due AutoPay mandates, expire stale gateway payments, deliver webhooks |
| `ratelimit.py`, `audit.py`, `errors.py`, `logs.py` | Rate limiting, audit log, error envelope, structured logs |
| `seed.py` | Idempotent demo data (banks, customers, staff, merchant, history) |
| `routers/` | HTTP layer: `auth`, `psp`, `bank`, `staff` (+ ops), `gateway`, `demo_store`, `sms`, `health` |

### Frontend (`frontend/src`)

| Path | Responsibility |
|---|---|
| `app/page.tsx` | Landing page with every entry point |
| `app/app/*` | PayNova app (mobile-first PWA): login, onboarding, pay, scan, QR, history, requests, AutoPay, insights, wallet, profile |
| `app/bank/[bankCode]/*` | Net-banking portal per simulated bank (themed by `data-bank`) |
| `app/staff/*`, `app/ops` | Bank staff console and platform ops dashboard |
| `app/merchant`, `app/store`, `app/checkout/[orderId]`, `app/docs/gateway` | Merchant console, Demo Store, hosted checkout, gateway API docs |
| `app/phone` | Simulated handset showing SMS messages |
| `lib/api.ts` | Fetch wrapper: base URL, bearer token per audience, refresh-token rotation, error mapping |
| `lib/session-store.ts` | Zustand store persisted to localStorage: token pairs per audience (`psp`, `staff`, `bank:<code>`) and a device id |
| `components/` | UI kit (`ui/`), feature components per area, theme toggle, motion helpers |
| `app/globals.css` | Theme tokens (CSS variables) for light and dark, bank themes, 3D card and background effects |

Theme: `next-themes` with the `class` strategy. It stores the choice in localStorage, defaults to
the OS preference and sets the class before first paint, so there is no flash of the wrong theme.

## Data model

All tables are defined in `backend/app/models.py` and created by Alembic migrations
(`backend/alembic/versions`).

- **Banking:** `Bank`, `BankCustomer`, `Account` (customer accounts plus system accounts such as
  cash and settlement), `DebitCard`, `Beneficiary`.
- **Ledger:** `JournalEntry` with `JournalLine` rows; every entry balances (enforced in code and
  by database constraints).
- **App (PSP):** `PspUser`, `LinkedAccount`, `Vpa`, `Otp`, `Notification`, `SmsMessage`,
  `BlockedPayee`.
- **Payments:** `Transaction`, `TxnEvent` (status timeline), `IdempotencyKey`,
  `CollectRequest`, `Mandate`, `Dispute`.
- **Gateway:** `MerchantKey`, `WebhookEndpoint`, `GatewayOrder`, `GatewayPayment`,
  `GatewayRefund`, `WebhookDelivery`, `DemoStoreOrder`.
- **Access:** `StaffUser` (roles: bank staff, platform admin), `RefreshToken`, `AuditLog`.

## External services

| Service | Used for | Default |
|---|---|---|
| Neon PostgreSQL | Production database | required |
| Render | Hosts the API Docker image | — |
| Vercel | Hosts the Next.js frontend | — |
| Redis | Shared rate limits and event pub/sub across replicas | off (in-memory) |
| Razorpay | Real gateway for wallet top-ups | off (`GATEWAY_PROVIDER=demo`) |
| Twilio | Real SMS in addition to the demo inbox | off (`SMS_PROVIDER=demo`) |
| OpenAI-compatible API | Wording for spend insights | off (`LLM_PROVIDER=fake`) |

## Local setup

With Docker:

```bash
docker compose up -d --build --wait   # postgres, backend (migrates + seeds), frontend
open http://localhost:21100
```

Without Docker (needs a local Postgres, Python 3.12 with uv, Node 24):

```bash
cd backend && uv sync && uv run alembic upgrade head && uv run python -m app.seed
uv run uvicorn app.main:app --port 21101 --reload
cd ../frontend && npm ci && NEXT_PUBLIC_API_URL=http://localhost:21101 npm run dev
```

Demo logins are listed in the README under "Demo account".

## Tests

| Suite | Command | Notes |
|---|---|---|
| Backend unit + integration | `cd backend && uv run pytest` | Needs Postgres at `TEST_DATABASE_URL` (default `localhost:21110/paynova_test`) |
| Backend lint / types | `uv run ruff check . && uv run ruff format --check . && uv run mypy app` | |
| Frontend unit | `cd frontend && npm test` | Vitest + Testing Library |
| Frontend lint / types / build | `npm run lint && npm run typecheck && npm run build` | |
| End to end | `cd frontend && npx playwright test` | Against the running docker compose stack |

CI (`.github/workflows/ci.yml`) runs all of these on every push to `main` and on pull requests.

## Deployment

- **API:** Render builds `backend/Dockerfile`. On start the container runs
  `alembic upgrade head`, then `python -m app.seed` when `SEED_ON_START=true`, then uvicorn on
  `$PORT`. Health checks: `/health` and `/health/ready`.
- **Frontend:** Vercel project `paynova`, deployed from the `frontend/` directory with
  `NEXT_PUBLIC_API_URL` pointing at the Render API:
  `cd frontend && vercel deploy --prod --build-env NEXT_PUBLIC_API_URL=https://paynova-api.onrender.com`.
  The production alias is <https://paynova-upi.vercel.app>.
- **Database:** Neon; migrations are applied by the API container on each start.

## Environment variables

Names only; see `backend/app/config.py` for defaults and `.env.example` for placeholders.

**Backend:** `ENVIRONMENT`, `LOG_LEVEL`, `LOG_JSON`, `CORS_ORIGINS`, `DATABASE_URL`,
`REDIS_URL`, `DEMO_MODE`, `DEMO_OTP`, `SEED_ON_START`, `JWT_SECRET`, `ACCESS_TOKEN_MINUTES`,
`REFRESH_TOKEN_DAYS`, `RATE_LIMIT_ENABLED`, `SCHEDULER_ENABLED`, `SCHEDULER_INTERVAL_SECONDS`,
`GATEWAY_PROVIDER`, `GATEWAY_MASTER_SECRET`, `SELF_BASE_URL`, `RAZORPAY_KEY_ID`,
`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `LLM_PROVIDER`, `LLM_MODEL`,
`OPENAI_API_KEY`, `OPENAI_BASE_URL`, `SMS_PROVIDER`, `TWILIO_ACCOUNT_SID`,
`TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `SMS_COUNTRY_CODE` (plus the limit settings in
`config.py`, e.g. `PER_TXN_LIMIT_PAISE`, `DAILY_LIMIT_PAISE`).

**Tests:** `TEST_DATABASE_URL`.

**Frontend:** `NEXT_PUBLIC_API_URL` (build time). Docker compose sets it from `PUBLIC_API_URL`.
