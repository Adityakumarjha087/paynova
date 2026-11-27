import type { Metadata } from "next";
import Link from "next/link";
import { DemoBanner, Logo } from "@/components/brand";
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
    <figure className="my-3">
      <figcaption className="mb-1 text-xs font-medium text-muted-foreground">{label}</figcaption>
      <pre className="overflow-x-auto rounded-lg border border-border bg-[#0f1a18] p-4 text-xs leading-relaxed text-[#d7ece7]">
        <code>{children}</code>
      </pre>
    </figure>
  );
}

function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="mt-12 scroll-mt-20 border-b border-border pb-2 text-xl font-semibold">
      {children}
    </h2>
  );
}

export default function GatewayDocsPage() {
  return (
    <div className="min-h-screen">
      <DemoBanner />
      <header className="sticky top-0 z-10 border-b border-border bg-card/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <Link href="/" className="flex items-center gap-2">
            <Logo />
            <span className="text-sm text-muted-foreground">Checkout API</span>
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <Link href="/merchant" className="text-primary hover:underline">Merchant console</Link>
            <ThemeToggle />
          </div>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 lg:grid-cols-[200px_1fr]">
        <nav aria-label="On this page" className="hidden lg:block">
          <ul className="sticky top-20 space-y-1 text-sm">
            {sections.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="text-muted-foreground hover:text-primary">{label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <article className="min-w-0 max-w-3xl">
          <h1 className="text-3xl font-bold tracking-tight">PayNova Checkout — API reference</h1>
          <p className="mt-2 text-muted-foreground">
            A sandbox payment gateway with a familiar order → payment → signature model. Money moves only inside the
            PayNova simulation: UPI and netbanking payments debit the payer&apos;s simulated bank account through the
            switch and credit your settlement account.
          </p>

          <H2 id="overview">Overview</H2>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
            <li>Your server creates an <strong>order</strong> with the amount in paise.</li>
            <li>The shopper pays on the hosted checkout (UPI ID, UPI QR, card or netbanking).</li>
            <li>PayNova captures the <strong>payment</strong> and redirects back with <code>order_id</code>, <code>payment_id</code> and a <code>signature</code>.</li>
            <li>Your server verifies the signature (and/or consumes the <code>payment.captured</code> webhook) before fulfilling.</li>
          </ol>
          <p className="mt-3 text-sm">Base URL: <code className="rounded bg-muted px-1">{API}</code>. All amounts are integers in paise; currency is INR.</p>

          <H2 id="auth">Authentication</H2>
          <p className="mt-3 text-sm">
            Server-to-server calls use HTTP Basic auth with your <code>key_id</code> as the username and{" "}
            <code>key_secret</code> as the password. Generate keys in the <Link href="/merchant" className="text-primary hover:underline">merchant console</Link>;
            the secret is shown once. Never expose the secret in browser code — only the <code>key_id</code> goes to the
            checkout URL.
          </p>
          <Code label="Header">{`Authorization: Basic base64(key_id:key_secret)`}</Code>

          <H2 id="endpoints">Endpoints</H2>
          <div className="mt-3 overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2">Method</th>
                  <th scope="col" className="px-3 py-2">Path</th>
                  <th scope="col" className="px-3 py-2">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {endpoints.map(([m, p, d]) => (
                  <tr key={p + m}>
                    <td className="px-3 py-2"><span className={m === "POST" ? "font-semibold text-brand-2" : "font-semibold text-primary"}>{m}</span></td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{p}</td>
                    <td className="px-3 py-2 text-muted-foreground">{d}</td>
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

          <H2 id="flow">Checkout flow</H2>
          <p className="mt-3 text-sm">
            Redirect to <code>/checkout/{"{order_id}"}?key_id=…&amp;callback_url=…</code>. The callback must be a relative
            path on the same site. On capture the shopper is sent to the callback with the three query parameters.
          </p>
          <Code label="Browser">{redirect}</Code>

          <H2 id="signature">Verify the signature</H2>
          <p className="mt-3 text-sm">
            <code>signature = HMAC_SHA256(key_secret, order_id + &quot;|&quot; + payment_id)</code>, hex encoded. Compare in
            constant time.
          </p>
          <Code label="Node.js">{nodeVerify}</Code>
          <Code label="Python">{pyVerify}</Code>

          <H2 id="webhooks">Webhooks</H2>
          <p className="mt-3 text-sm">
            Register endpoints in the merchant console. Events: <code>payment.captured</code>, <code>payment.failed</code>,{" "}
            <code>order.paid</code>, <code>refund.processed</code>. Each request carries{" "}
            <code>X-PayNova-Signature = HMAC_SHA256(webhook_secret, raw_body)</code>. Non-2xx responses or timeouts are
            retried with exponential backoff (10 s, 30 s, 90 s, …) up to 5 attempts; every attempt appears in the
            delivery log, where you can also retry manually.
          </p>
          <Code label="Delivery">{webhookPayload}</Code>
          <Code label="Verify (Express)">{webhookVerify}</Code>

          <H2 id="sandbox">Sandbox test values</H2>
          <div className="mt-3 overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2">Method</th>
                  <th scope="col" className="px-3 py-2">Value</th>
                  <th scope="col" className="px-3 py-2">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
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
                    <td className="px-3 py-2">{m}</td>
                    <td className="px-3 py-2 font-mono text-xs">{v}</td>
                    <td className="px-3 py-2 text-muted-foreground">{r}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">Every method also offers “Simulate success / failure / timeout” buttons on the checkout.</p>

          <H2 id="example">End-to-end example</H2>
          <p className="mt-3 text-sm">
            The <Link href="/store" className="text-primary hover:underline">Demo Store</Link> is a working integration:
            its server creates orders with its own key, sends shoppers to the hosted checkout, verifies the signature on
            the success page and marks orders paid from the <code>payment.captured</code> webhook.
          </p>
        </article>
      </div>
    </div>
  );
}
