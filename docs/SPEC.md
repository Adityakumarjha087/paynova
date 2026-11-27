# PayNova — UPI-style payments platform + simulated banks (portfolio project)

Build "PayNova" in /Users/apple/Desktop/project/paynova: a production-quality, fully working **simulation** of the
Indian UPI ecosystem — a consumer payments app (PSP app), a central switch (NPCI-like router), and multiple
simulated banks each with its own net-banking website. Real UPI needs an NPCI licence + sponsor bank, so all money
moves on an internal double-entry ledger; the architecture must mirror the real flow so it reads as a serious
fintech system. The brand must be ORIGINAL: do not copy the name, logo, colours, layout or wording of Paytm,
Google Pay, PhonePe, BHIM or any real bank. Simulated banks get original fictional names (e.g. "Aurora Bank",
"Meridian Bank", "Kaveri Co-operative Bank") with fictional IFSC prefixes (e.g. AURB0001234) — never real IFSCs.
Clearly label the UI "Demo — no real money".

## Architecture (one backend service, clear module boundaries, so it fits one free Render instance)
- **bank-core** (per simulated bank): customers, savings/current accounts (account number, IFSC, balance derived
  from ledger), debit cards (masked), beneficiaries, statements, NEFT/IMPS-style transfers between accounts and
  across banks, daily limits, account freeze, KYC status.
- **switch** (NPCI-like): VPA (UPI ID) registry and resolution (`name@paynova`), mobile-number → primary VPA
  mapping, routes debit/credit legs to the right bank, transaction states (INITIATED → DEBITED → CREDITED →
  SUCCESS / FAILED / REVERSED), automatic reversal of the debit leg if the credit leg fails, idempotency on
  every request, unique RRN/UTR per transaction.
- **psp-app** (PayNova app): user signup with mobile + OTP (OTP simulated: shown in a dev toast / logged, fixed
  code in demo mode), device binding (simulated), creating UPI IDs, linking bank accounts discovered by mobile
  number (like real UPI account discovery), setting/changing a 4- or 6-digit **UPI PIN** (hashed with argon2/bcrypt,
  set via last-6-digits-of-debit-card + expiry + OTP flow like real UPI), PIN attempt lockout.
- **Ledger:** strict double-entry (every transfer = balanced journal entries in one DB transaction), balances
  never stored as a mutable truth without the journal, `SELECT ... FOR UPDATE` / serializable isolation to stop
  double-spend, money as integer paise (never floats), CHECK constraints, idempotency keys table.

## PayNova app features (mobile-first PWA, also nice on desktop)
1. Onboarding: mobile + OTP, name, auto-create `mobile@paynova` and custom UPI ID (`aditya@paynova`, availability check).
2. Link bank account: pick bank → accounts found for your mobile → link → set UPI PIN. Multiple banks; choose primary.
3. **Pay**: to UPI ID (verify payee name before paying — show the registered name), to mobile number, to bank
   account + IFSC, by scanning a QR (camera via a JS QR lib; also upload image) — enter amount + note → UPI PIN pad
   → animated success/failure screen with UTR.
4. **Request money (collect)**: send collect request to a UPI ID; payee sees pending requests and approves with PIN or declines; expiry.
5. **My QR**: personal QR (upi://pay?pa=...&pn=...&am=... standard intent format), downloadable; merchant QR with fixed amount.
6. Check balance (requires PIN), transaction history with filters/search, transaction detail with status timeline, download receipt (PDF or printable).
7. Contacts/recent payees, split bill between contacts (creates collect requests), scheduled/recurring payments (UPI AutoPay-style mandate, run by a scheduler; inline/cron-safe on free tier).
8. Limits & safety: per-txn and daily limits (configurable), new-device cooling limit, velocity checks, suspicious-payee warning (rule-based risk score), raise a dispute/complaint on a transaction, notifications centre (in-app; realtime via SSE/WebSocket).
9. Profile: manage UPI IDs, change PIN, reset PIN, remove bank, block a UPI ID/contact, dark/light mode.

## Bank net-banking websites (one app, themed per bank via route `/bank/[bankCode]`)
- Customer login (customer ID + password, simulated OTP 2FA), dashboard with accounts, balance, recent transactions.
- Account statement with date range, CSV/PDF export; transaction details shows UPI transactions coming from PayNova with UTR.
- Fund transfer: add beneficiary (account + IFSC, cooling period simulated), NEFT/IMPS transfer to any simulated bank.
- Debit card management (block/unblock, set limits), cheque book request (stub), profile, change password.
- UPI section: see linked UPI apps, disable UPI for an account.
- **Bank admin/staff console** (role-based): view customers, freeze/unfreeze account, credit a deposit (to fund demo
  accounts), view switch transactions and reversals, dispute queue (resolve → refund).
- **Platform ops dashboard** (super admin): transaction volume, success rate, failure reasons, p95 latency, top banks — charts.

## Tech stack (match the rest of the portfolio)
- Backend: Python 3.12, FastAPI, SQLAlchemy 2 async, Alembic, Pydantic v2, PostgreSQL 16, Redis optional (must
  run without it: in-memory fallbacks for rate limit / pubsub), argon2 for PINs/passwords, JWT access + rotating
  refresh tokens, RBAC (user, bank_customer, bank_staff, platform_admin), structured logging, OpenAPI docs,
  global error handling with stable error codes (mirroring UPI-style response codes, e.g. U30 insufficient funds,
  ZM invalid PIN — original wording), rate limiting, health/readiness endpoints.
- Frontend: Next.js 15 App Router, TypeScript, Tailwind v4, shadcn/ui-style components, TanStack Query, Zustand,
  Recharts, PWA manifest, responsive, accessible (keyboard PIN pad, ARIA), dark/light, loading/empty/error states.
- Optional AI touch (pluggable LLM, fake offline provider default — same pattern as the other repos): natural-
  language spend insights ("How much did I spend on food last month?") over the user's own transactions only.

## Quality bar (non-negotiable)
- Tests: pytest unit + integration with a real Postgres (testcontainers or compose service) — ledger invariants
  (sum of all balances constant, no negative balance), concurrent payments race test (e.g. 20 parallel debits on
  one account → no overdraft, no double-spend), idempotent retry returns same txn, reversal on credit failure, PIN
  lockout, limits, collect expiry, IDOR/tenant isolation (user A can't see B's txns or accounts), auth edge cases.
  Target ≥ 85% backend coverage. Frontend component tests (Vitest + Testing Library). Playwright e2e: onboard →
  link bank → set PIN → pay a UPI ID → recipient sees credit → bank statement shows UTR; collect request flow;
  net-banking login + NEFT transfer.
- Docker: Dockerfiles + docker-compose.yml (postgres, backend, frontend; redis optional) — pick free host ports
  that don't clash with the other projects (check ~/Desktop/project/*/docker-compose.yml; e.g. 21xxx range).
- Seed: 3 banks, ~12 customers with accounts and balances, PayNova users with linked accounts and UPI IDs,
  ~300 historical transactions over 60 days, a merchant, pending collect requests, a dispute. Document demo logins.
- CI: GitHub Actions (lint ruff/mypy, eslint/tsc, tests, build images, e2e on compose) pinned to ubuntu-24.04. Must be green.
- README: overview, "Demo — simulated money" disclaimer, features, Mermaid architecture + payment sequence
  diagram (app → switch → payer bank debit → payee bank credit → callbacks), tech table, setup, env table, API docs,
  deployment guide, key engineering decisions (double-entry, idempotency, isolation level, reversal saga), screenshots
  (real ones captured with Playwright into docs/screenshots and embedded), demo credentials.
- Security: PIN never logged/returned, PIN pad input not stored in client state longer than needed, CSRF-safe
  auth design, strict CORS, secure headers, input validation on amounts (>0, ≤ limits, max 2 decimals → paise),
  VPA format validation, audit log of sensitive actions.

## Git (strict — the user's rules)
- `git init` with LOCAL config only: user.name "Aditya kumar jha", user.email "139031943+Adityakumarjha087@users.noreply.github.com".
  Never touch global git config.
- Small conventional commits as you build. Commit messages and file contents must not mention any development tooling or
  assistants, and carry no Co-Authored-By trailers. No secret-shaped literals — use obviously-fake placeholders in .env.example.
- LOCAL ONLY: do NOT create a GitHub repo, do NOT push, do NOT deploy anywhere, do NOT create Neon/Render/Vercel
  resources. Publishing and deployment happen later only after the user approves. Include the deployment guide in the
  README (Neon + Render + Vercel, like /Users/apple/Desktop/project/documind) and make the code deploy-ready
  ($PORT, migrations + idempotent seed on start, hosted Postgres URL normalisation, in-process scheduler, no Redis required).

## Final report (concise)
Local URLs/ports, demo logins, test counts + coverage, CI status, what's simulated, anything not done — stated plainly.
Also write it to a local report file.
