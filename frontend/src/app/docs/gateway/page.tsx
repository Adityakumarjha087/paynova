import type { Metadata } from "next";
import Link from "next/link";
import { DemoBanner, Logo } from "@/components/brand";
import { CopyButton } from "@/components/checkout/copy-button";
import { ThemeToggle } from "@/components/theme-toggle";

export const metadata: Metadata = {
  title: "Gateway API",
  description: "PayNova Checkout sandbox: orders, payments, signatures, refunds and webhooks.",
};

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:21101";

const sections = [
  ["overview", "Overview"],
  ["auth", "Authentication"],
  ["endpoints", "Endpoints"],
  ["flow", "Checkout flow"],
  ["signature", "Verify the signature"],
  ["webhooks", "Webhooks"],
  ["sandbox", "Sandbox test values"],
  ["example", "End-to-end example"],
] as const;

const endpoints: [string, string, string][] = [
  ["POST", "/gateway/v1/orders", "Create an order. Body: amount (paise), currency (INR), receipt, notes. Send an Idempotency-Key header to make retries safe."],
  ["GET", "/gateway/v1/orders/{order_id}", "Fetch an order (status created → attempted → paid)."],
  ["GET", "/gateway/v1/orders/{order_id}/payments", "All payment attempts for an order."],
  ["GET", "/gateway/v1/payments/{payment_id}", "Fetch a payment (captured, failed, refunded, partially_refunded)."],
  ["POST", "/gateway/v1/payments/{payment_id}/refund", "Full refund (empty body) or partial refund ({ amount } in paise). Never exceeds the captured amount."],
  ["GET", "/gateway/v1/refunds/{refund_id}", "Fetch a refund."],
  ["GET", "/gateway/v1/settlements", "Daily settlement summary: gross, refunds, fees, net."],
];

const curlCreate = `curl -X POST ${API}/gateway/v1/orders \\
  -u "$PAYNOVA_KEY_ID:$PAYNOVA_KEY_SECRET" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-1042" \\
  -d '{"amount": 34900, "currency": "INR", "receipt": "order-1042", "notes": {"sku": "MUG-300"}}'`;

const orderResponse = `{
  "id": "order_Xb81pQe4LmT2Zc",
  "entity": "order",
  "amount": 34900,
  "amount_paid": 0,
  "amount_due": 34900,
  "currency": "INR",
  "receipt": "order-1042",
  "status": "created",
  "attempts": 0,
  "notes": { "sku": "MUG-300" },
  "created_at": 1767225600
}`;

const redirect = `// After creating the order on your server, send the shopper to the hosted checkout:
const url = \`/checkout/\${order.id}?key_id=\${KEY_ID}&callback_url=\${encodeURIComponent("/store/success")}\`;
window.location.href = url;

// On success PayNova redirects to:
//   /store/success?order_id=order_...&payment_id=pay_...&signature=<hex>`;

const nodeVerify = `import crypto from "node:crypto";

export function verifyPayment({ order_id, payment_id, signature }, keySecret) {
  const expected = crypto
    .createHmac("sha256", keySecret)
    .update(\`\${order_id}|\${payment_id}\`)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}`;

const pyVerify = `import hashlib
import hmac


def verify_payment(order_id: str, payment_id: str, signature: str, key_secret: str) -> bool:
    expected = hmac.new(
        key_secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(expected, signature)`;

const webhookPayload = `POST /your/webhook/url
Content-Type: application/json
X-PayNova-Event: payment.captured
X-PayNova-Event-Id: evt_3Rk2vXp9QaLm0B
X-PayNova-Signature: 5d1c…  (hex HMAC_SHA256(webhook_secret, raw body))

{
  "id": "evt_3Rk2vXp9QaLm0B",
  "entity": "event",
  "event": "payment.captured",
  "created_at": 1767225660,
  "payload": {
    "payment": {
      "id": "pay_Qm2nV7c1XsP0Rt",
      "order_id": "order_Xb81pQe4LmT2Zc",
      "amount": 34900,
      "status": "captured",
      "method": "upi"
    }
  }
}`;

const webhookVerify = `// Express: verify against the *raw* body, then respond 2xx quickly.
app.post("/webhooks/paynova", express.raw({ type: "application/json" }), (req, res) => {
  const expected = crypto.createHmac("sha256", process.env.PAYNOVA_WEBHOOK_SECRET)
    .update(req.body).digest("hex");
  const given = req.get("X-PayNova-Signature") ?? "";
  if (expected.length !== given.length ||
      !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given))) {
    return res.status(401).end();
  }
  const event = JSON.parse(req.body.toString());
  // De-duplicate on event.id: deliveries are at-least-once.
  res.status(200).end();
});`;

const refundCurl = `# Partial refund of Rs 100
curl -X POST ${API}/gateway/v1/payments/pay_Qm2nV7c1XsP0Rt/refund \\
  -u "$PAYNOVA_KEY_ID:$PAYNOVA_KEY_SECRET" \\
  -H "Content-Type: application/json" \\
  -d '{"amount": 10000, "notes": {"reason": "size exchange"}}'`;

function Code({ children, label }: { children: string; label: string }) {
  return (
    <figure className="my-4 overflow-hidden rounded-2xl border border-[#1d2f2b] bg-[#0b1513] shadow-[var(--shadow-soft)] dark:border-border">
      <figcaption className="flex items-center justify-between gap-3 border-b border-white/10 bg-white/[0.03] px-4 py-2">
        <span className="flex items-center gap-2">
          <span aria-hidden className="flex gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#ff6b6b]/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#f2a71b]/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#2bc2ab]/80" />
          </span>
          <span className="text-xs font-semibold text-[#9fb8b2]">{label}</span>
        </span>
        <CopyButton text={children} label={label} />
      </figcaption>
      <pre className="overflow-x-auto p-4 font-mono text-[12.5px] leading-relaxed text-[#d7ece7]">
        <code>{children}</code>
      </pre>
    </figure>
  );
}

function H2({ id, n, children }: { id: string; n: number; children: React.ReactNode }) {
  return (
    <h2 id={id} className="group mt-14 flex scroll-mt-24 items-center gap-3 text-xl font-bold tracking-tight">
      <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 font-mono text-xs font-bold text-primary">
        {String(n).padStart(2, "0")}
      </span>
      {children}
      <a href={`#${id}`} aria-label={`Link to ${typeof children === "string" ? children : id}`} className="text-muted-foreground/0 transition-colors group-hover:text-muted-foreground">
        #
      </a>
    </h2>
  );
}

function Method({ m }: { m: string }) {
  return (
    <span
      className={
        "inline-flex min-w-12 justify-center rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold " +
        (m === "POST" ? "bg-brand-2/15 text-accent-foreground" : "bg-primary/12 text-primary")
      }
    >
      {m}
    </span>
  );
}

export default function GatewayDocsPage() {
  return (
    <div className="bg-mesh min-h-screen">
      <DemoBanner />
      <header className="sticky top-0 z-20 border-b border-border/70 glass">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/" className="flex min-w-0 items-center gap-2 rounded-xl">
            <Logo />
            <span className="hidden rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-semibold text-muted-foreground sm:inline">
              Checkout API
            </span>
          </Link>
          <div className="flex items-center gap-1 text-sm">
            <Link href="/store" className="hidden rounded-lg px-3 py-1.5 font-medium text-muted-foreground hover:bg-muted hover:text-foreground sm:inline-block">
              Demo Store
            </Link>
            <Link href="/merchant" className="rounded-lg px-3 py-1.5 font-semibold text-primary hover:bg-primary/10">
              Merchant console
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:py-12">
        <aside className="hidden lg:block">
          <nav aria-label="On this page" className="sticky top-24 rounded-2xl border border-border/70 bg-card/80 p-3 shadow-[var(--shadow-soft)] dark:shadow-none">
            <p className="px-2 pb-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">On this page</p>
            <ul className="space-y-0.5 text-sm">
              {sections.map(([id, label], i) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <span aria-hidden className="font-mono text-[10px] text-muted-foreground/70">{String(i + 1).padStart(2, "0")}</span>
                    {label}
                  </a>
                </li>
              ))}
            </ul>
            <div className="mt-3 rounded-xl bg-primary/8 p-3 text-xs">
              <p className="font-semibold text-primary">Sandbox only</p>
              <p className="mt-0.5 text-muted-foreground">No real money moves. Use the test values below.</p>
            </div>
          </nav>
        </aside>
        <article className="min-w-0 max-w-3xl [&_p_code]:rounded-md [&_p_code]:bg-muted [&_p_code]:px-1.5 [&_p_code]:py-0.5 [&_p_code]:font-mono [&_p_code]:text-[0.85em] [&_p_code]:text-foreground [&_li_code]:rounded-md [&_li_code]:bg-muted [&_li_code]:px-1.5 [&_li_code]:py-0.5 [&_li_code]:font-mono [&_li_code]:text-[0.85em]">
          <div className="bg-hero relative isolate overflow-hidden rounded-3xl p-6 text-white shadow-[var(--shadow-lift)] sm:p-8">
            <div aria-hidden className="bg-dots absolute inset-0 -z-10 opacity-20" />
            <p className="inline-flex items-center rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.16em]">API reference · v1</p>
            <h1 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">PayNova Checkout — API reference</h1>
            <p className="mt-3 max-w-2xl text-sm text-white/85 sm:text-base">
              A sandbox payment gateway with a familiar order → payment → signature model. Money moves only inside the
              PayNova simulation: UPI and netbanking payments debit the payer&apos;s simulated bank account through the
              switch and credit your settlement account.
            </p>
            <dl className="mt-6 grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
              {[
                ["Auth", "HTTP Basic key_id:key_secret"],
                ["Amounts", "Integer paise · INR"],
                ["Signatures", "HMAC-SHA256, hex"],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-white/12 px-3 py-2 ring-1 ring-white/20 backdrop-blur">
                  <dt className="text-white/70">{k}</dt>
                  <dd className="font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <nav aria-label="Sections" className="-mx-4 mt-5 flex gap-2 overflow-x-auto px-4 pb-1 lg:hidden">
            {sections.map(([id, label]) => (
              <a key={id} href={`#${id}`} className="shrink-0 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                {label}
              </a>
            ))}
          </nav>

          <H2 id="overview" n={1}>Overview</H2>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed marker:font-bold marker:text-primary">
            <li>Your server creates an <strong>order</strong> with the amount in paise.</li>
            <li>The shopper pays on the hosted checkout (UPI ID, UPI QR, card or netbanking).</li>
            <li>PayNova captures the <strong>payment</strong> and redirects back with <code>order_id</code>, <code>payment_id</code> and a <code>signature</code>.</li>
            <li>Your server verifies the signature (and/or consumes the <code>payment.captured</code> webhook) before fulfilling.</li>
          </ol>
          <p className="mt-4 text-sm leading-relaxed">Base URL: <code>{API}</code>. All amounts are integers in paise; currency is INR.</p>

          <H2 id="auth" n={2}>Authentication</H2>
          <p className="mt-4 text-sm leading-relaxed">
            Server-to-server calls use HTTP Basic auth with your <code>key_id</code> as the username and{" "}
            <code>key_secret</code> as the password. Generate keys in the <Link href="/merchant" className="text-primary hover:underline">merchant console</Link>;
            the secret is shown once. Never expose the secret in browser code — only the <code>key_id</code> goes to the
            checkout URL.
          </p>
          <Code label="Header">{`Authorization: Basic base64(key_id:key_secret)`}</Code>

          <H2 id="endpoints" n={3}>Endpoints</H2>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-border/70 bg-card shadow-[var(--shadow-soft)] dark:shadow-none">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-2.5">Method</th>
                  <th scope="col" className="px-4 py-2.5">Path</th>
                  <th scope="col" className="px-4 py-2.5">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {endpoints.map(([m, p, d]) => (
                  <tr key={p + m}>
                    <td className="px-3 py-2.5"><Method m={m} /></td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs">{p}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">{d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Code label="Create an order">{curlCreate}</Code>
          <Code label="Response">{orderResponse}</Code>
          <p className="text-sm">
            Repeating the request with the same <code>Idempotency-Key</code> returns the same order; reusing the key
            with different parameters returns <code>409</code>. Errors use the shape{" "}
            <code>{`{"error": {"code": "...", "message": "..."}}`}</code>.
          </p>
          <Code label="Refund">{refundCurl}</Code>

          <H2 id="flow" n={4}>Checkout flow</H2>
          <p className="mt-4 text-sm leading-relaxed">
            Redirect to <code>/checkout/{"{order_id}"}?key_id=…&amp;callback_url=…</code>. The callback must be a relative
            path on the same site. On capture the shopper is sent to the callback with the three query parameters.
          </p>
          <Code label="Browser">{redirect}</Code>

          <H2 id="signature" n={5}>Verify the signature</H2>
          <p className="mt-4 text-sm leading-relaxed">
            <code>signature = HMAC_SHA256(key_secret, order_id + &quot;|&quot; + payment_id)</code>, hex encoded. Compare in
            constant time.
          </p>
          <Code label="Node.js">{nodeVerify}</Code>
          <Code label="Python">{pyVerify}</Code>

          <H2 id="webhooks" n={6}>Webhooks</H2>
          <p className="mt-4 text-sm leading-relaxed">
            Register endpoints in the merchant console. Events: <code>payment.captured</code>, <code>payment.failed</code>,{" "}
            <code>order.paid</code>, <code>refund.processed</code>. Each request carries{" "}
            <code>X-PayNova-Signature = HMAC_SHA256(webhook_secret, raw_body)</code>. Non-2xx responses or timeouts are
            retried with exponential backoff (10 s, 30 s, 90 s, …) up to 5 attempts; every attempt appears in the
            delivery log, where you can also retry manually.
          </p>
          <Code label="Delivery">{webhookPayload}</Code>
          <Code label="Verify (Express)">{webhookVerify}</Code>

          <H2 id="sandbox" n={7}>Sandbox test values</H2>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-border/70 bg-card shadow-[var(--shadow-soft)] dark:shadow-none">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-2.5">Method</th>
                  <th scope="col" className="px-4 py-2.5">Value</th>
                  <th scope="col" className="px-4 py-2.5">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {([
                  ["UPI ID", "success@paynova", "Captured immediately"],
                  ["UPI ID", "failure@paynova", "Declined"],
                  ["UPI ID", "timeout@paynova", "Pending, then fails as timed out"],
                  ["UPI ID", "any real PayNova UPI ID", "Collect request; approve with UPI PIN in the app"],
                  ["UPI QR", "scan from PayNova app", "Debits the scanning user's bank account"],
                  ["Card", "4111 1111 1111 1111", "OTP step (123456), then captured"],
                  ["Card", "4000 0000 0000 0002", "Declined"],
                  ["Card", "4000 0000 0000 0119", "Timeout"],
                  ["Netbanking", "Aurora / Meridian / Kaveri", "Log in to the bank portal and approve"],
                ] as [string, string, string][]).map(([m, v, r]) => (
                  <tr key={m + v}>
                    <td className="px-4 py-2.5">{m}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{v}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">{r}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">Every method also offers “Simulate success / failure / timeout” buttons on the checkout.</p>

          <H2 id="example" n={8}>End-to-end example</H2>
          <p className="mt-4 text-sm leading-relaxed">
            The <Link href="/store" className="text-primary hover:underline">Demo Store</Link> is a working integration:
            its server creates orders with its own key, sends shoppers to the hosted checkout, verifies the signature on
            the success page and marks orders paid from the <code>payment.captured</code> webhook.
          </p>
        </article>
      </div>
    </div>
  );
}
