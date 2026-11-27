"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CheckCircle2, CreditCard, QrCode as QrIcon, ShieldCheck, Smartphone, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Logo } from "@/components/brand";
import { QrCode } from "@/components/qr-code";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState, Skeleton, Spinner } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/input";
import { ApiError, post, publicApi } from "@/lib/api";
import { rupees } from "@/lib/format";
import type { Bank, GatewayPayment } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  CAPTURED_STATES,
  type CheckoutView,
  formatCardNumber,
  formatExpiry,
  PENDING_STATES,
  SANDBOX_UPI,
  successRedirect,
  TEST_CARDS,
} from "./logic";

type Method = "upi_collect" | "upi_qr" | "card" | "netbanking";
type Outcome = "success" | "failure" | "timeout";

const METHODS: { id: Method; label: string; icon: typeof Smartphone }[] = [
  { id: "upi_collect", label: "UPI ID", icon: Smartphone },
  { id: "upi_qr", label: "UPI QR", icon: QrIcon },
  { id: "card", label: "Card", icon: CreditCard },
  { id: "netbanking", label: "Netbanking", icon: Building2 },
];
const UPI_WINDOW_SECONDS = 120;

const base = (orderId: string) => `/api/gateway/checkout/orders/${encodeURIComponent(orderId)}`;
const payBase = (pid: string) => `/api/gateway/checkout/payments/${encodeURIComponent(pid)}`;

function errMessage(e: unknown): string {
  return e instanceof ApiError ? e.message : "Something went wrong. Please try again.";
}

export function CheckoutClient({
  orderId,
  keyId,
  callbackUrl,
}: {
  orderId: string;
  keyId: string | null;
  callbackUrl: string | null;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const [method, setMethod] = useState<Method>("upi_collect");
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const view = useQuery({
    queryKey: ["checkout", orderId, keyId],
    queryFn: () => publicApi<CheckoutView>(`${base(orderId)}${keyId ? `?key_id=${encodeURIComponent(keyId)}` : ""}`),
  });

  // Resume an in-flight or captured payment (e.g. coming back from the bank's portal).
  useEffect(() => {
    if (!view.data || paymentId) return;
    const resumable = view.data.payments.find((p) => CAPTURED_STATES.has(p.status) || PENDING_STATES.has(p.status));
    if (resumable) setPaymentId(resumable.id);
  }, [view.data, paymentId]);

  const payment = useQuery({
    queryKey: ["checkout-payment", paymentId],
    queryFn: () => publicApi<GatewayPayment>(payBase(paymentId!)),
    enabled: !!paymentId,
    refetchInterval: (q) => (q.state.data && PENDING_STATES.has(q.state.data.status) ? 2000 : false),
  });
  const current = payment.data;

  const pay = useMutation({
    mutationFn: (body: Record<string, unknown>) => publicApi<GatewayPayment>(`${base(orderId)}/pay`, post(body)),
    onSuccess: (p) => {
      setFormError(null);
      qc.setQueryData(["checkout-payment", p.id], p);
      setPaymentId(p.id);
      setStartedAt(Date.now());
      if (p.status === "requires_bank_auth" && p.bank_redirect) {
        const back = `/checkout/${orderId}?${new URLSearchParams({
          ...(keyId ? { key_id: keyId } : {}),
          ...(callbackUrl ? { callback_url: callbackUrl } : {}),
        }).toString()}`;
        router.push(`${p.bank_redirect}?return_to=${encodeURIComponent(back)}`);
      }
    },
    onError: (e) => setFormError(errMessage(e)),
  });

  const simulate = useMutation({
    mutationFn: (outcome: Outcome) =>
      publicApi<GatewayPayment>(`${payBase(paymentId!)}/simulate`, post({ outcome })),
    onSuccess: (p) => qc.setQueryData(["checkout-payment", p.id], p),
    onError: (e) => setFormError(errMessage(e)),
  });

  const redirectTo = useMemo(
    () =>
      view.data && current && CAPTURED_STATES.has(current.status) && current.signature
        ? successRedirect(view.data.order, current, callbackUrl)
        : null,
    [view.data, current, callbackUrl],
  );
  useEffect(() => {
    if (!redirectTo) return;
    const t = setTimeout(() => router.push(redirectTo), 1500);
    return () => clearTimeout(t);
  }, [redirectTo, router]);

  const reset = () => {
    setPaymentId(null);
    setStartedAt(null);
    setFormError(null);
    void view.refetch();
  };

  const runSimulation = (outcome: Outcome, start: Record<string, unknown>) => {
    if (current && PENDING_STATES.has(current.status)) simulate.mutate(outcome);
    else pay.mutate({ ...start, simulate: outcome });
  };

  if (view.isLoading) {
    return (
      <Shell>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="mt-4 h-72 w-full" />
      </Shell>
    );
  }
  if (view.isError || !view.data) {
    return (
      <Shell>
        <ErrorState message={view.error ? errMessage(view.error) : "Order not found"} onRetry={() => void view.refetch()} />
      </Shell>
    );
  }
  const { order, merchant } = view.data;
  const busy = pay.isPending || simulate.isPending;

  return (
    <Shell>
      <Card>
        <CardContent className="flex items-center justify-between gap-4 p-5">
          <div>
            <p className="text-sm text-muted-foreground">Paying</p>
            <p className="text-lg font-semibold" data-testid="checkout-merchant">
              {merchant.name ?? "Merchant"}
            </p>
            <p className="text-xs text-muted-foreground">
              {order.receipt ?? order.id} · {merchant.vpa}
            </p>
          </div>
          <p className="text-2xl font-bold tabular-nums" data-testid="checkout-amount">
            {rupees(order.amount)}
          </p>
        </CardContent>
      </Card>

      {current && CAPTURED_STATES.has(current.status) ? (
        <ResultCard ok title="Payment successful" payment={current}>
          {redirectTo ? (
            <Spinner label="Returning to the merchant…" />
          ) : (
            <p className="text-sm text-muted-foreground">You can close this page.</p>
          )}
        </ResultCard>
      ) : current && current.status === "failed" ? (
        <ResultCard ok={false} title="Payment failed" payment={current}>
          <p className="text-sm text-muted-foreground" data-testid="checkout-error">
            {current.error_description ?? "The payment could not be completed."}
          </p>
          <Button onClick={reset}>Try again</Button>
        </ResultCard>
      ) : order.status === "paid" ? (
        <ResultCard ok title="This order is already paid" />
      ) : (
        <Card className="mt-4">
          <div role="tablist" aria-label="Payment method" className="grid grid-cols-4 border-b border-border">
            {METHODS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={method === id}
                aria-controls={`panel-${id}`}
                id={`tab-${id}`}
                disabled={!!current && PENDING_STATES.has(current.status)}
                onClick={() => {
                  setMethod(id);
                  setFormError(null);
                }}
                className={cn(
                  "flex flex-col items-center gap-1 px-2 py-3 text-xs font-medium sm:flex-row sm:justify-center sm:text-sm",
                  method === id ? "border-b-2 border-primary text-primary" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {label}
              </button>
            ))}
          </div>
          <CardContent className="p-5" role="tabpanel" id={`panel-${method}`} aria-labelledby={`tab-${method}`}>
            {method === "upi_collect" && (
              <UpiCollectPanel
                busy={busy}
                payment={current}
                startedAt={startedAt}
                onPay={(vpa) => pay.mutate({ method: "upi_collect", vpa })}
                onSimulate={(o) => runSimulation(o, { method: "upi_collect", vpa: "success@paynova" })}
              />
            )}
            {method === "upi_qr" && (
              <UpiQrPanel
                intent={view.data.upi_intent}
                busy={busy}
                payment={current}
                onStart={() => pay.mutate({ method: "upi_qr" })}
                onSimulate={(o) => runSimulation(o, { method: "upi_qr" })}
              />
            )}
            {method === "card" && (
              <CardPanel
                busy={busy}
                payment={current}
                otpHint={view.data.test_values.otp}
                orderId={orderId}
                onPay={(card) => pay.mutate({ method: "card", ...card })}
                onSimulate={(o) =>
                  runSimulation(o, { method: "card", card_number: "4111111111111111", card_expiry: "12/30", card_cvv: "123" })
                }
                onError={setFormError}
              />
            )}
            {method === "netbanking" && (
              <NetbankingPanel
                busy={busy}
                onPay={(bank) => pay.mutate({ method: "netbanking", bank_code: bank })}
                onSimulate={(o, bank) => runSimulation(o, { method: "netbanking", bank_code: bank })}
              />
            )}
            {formError && (
              <p role="alert" className="mt-4 text-sm text-destructive">
                {formError}
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-muted/40">
      <div className="no-print w-full bg-accent px-3 py-1 text-center text-xs font-medium text-accent-foreground" role="note">
        Sandbox — no real money. Test values only.
      </div>
      <div className="mx-auto max-w-lg px-4 py-6">
        <header className="mb-4 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <Logo />
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">Checkout sandbox</span>
          </span>
          <ThemeToggle />
        </header>
        <main>{children}</main>
        <p className="mt-6 flex items-center justify-center gap-1 text-xs text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Secured by PayNova Checkout (simulation)
        </p>
      </div>
    </div>
  );
}

function ResultCard({
  ok,
  title,
  payment,
  children,
}: {
  ok: boolean;
  title: string;
  payment?: GatewayPayment;
  children?: React.ReactNode;
}) {
  return (
    <Card className="mt-4">
      <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
        {ok ? (
          <CheckCircle2 className="animate-pop h-14 w-14 text-success" aria-hidden />
        ) : (
          <XCircle className="animate-pop h-14 w-14 text-destructive" aria-hidden />
        )}
        <h1 className="text-xl font-semibold" role="status">
          {title}
        </h1>
        {payment && (
          <p className="font-mono text-xs text-muted-foreground" data-testid="checkout-payment-id">
            {payment.id}
          </p>
        )}
        {children}
      </CardContent>
    </Card>
  );
}

function SimulateBar({ onSimulate, busy }: { onSimulate: (o: Outcome) => void; busy: boolean }) {
  return (
    <div className="mt-5 rounded-lg border border-dashed border-border p-3">
      <p className="mb-2 text-xs font-medium text-muted-foreground">Sandbox controls</p>
      <div className="flex flex-wrap gap-2">
        {(["success", "failure", "timeout"] as const).map((o) => (
          <Button key={o} type="button" variant="outline" size="sm" disabled={busy} onClick={() => onSimulate(o)}>
            Simulate {o}
          </Button>
        ))}
      </div>
    </div>
  );
}

function Waiting({ startedAt, label }: { startedAt: number | null; label: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, UPI_WINDOW_SECONDS - Math.floor((now - (startedAt ?? now)) / 1000));
  const mm = String(Math.floor(left / 60)).padStart(1, "0");
  const ss = String(left % 60).padStart(2, "0");
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg bg-muted p-4 text-center" aria-live="polite">
      <Spinner label={label} />
      <p className="text-xs text-muted-foreground">
        Time remaining <span className="font-mono">{mm}:{ss}</span>
      </p>
    </div>
  );
}

function UpiCollectPanel({
  busy,
  payment,
  startedAt,
  onPay,
  onSimulate,
}: {
  busy: boolean;
  payment: GatewayPayment | undefined;
  startedAt: number | null;
  onPay: (vpa: string) => void;
  onSimulate: (o: Outcome) => void;
}) {
  const [vpa, setVpa] = useState("");
  const waiting = payment && payment.method === "upi" && payment.flow === "collect" && payment.status === "pending";
  if (waiting) {
    return (
      <div className="space-y-3">
        <Waiting startedAt={startedAt} label="Waiting for approval…" />
        <p className="text-center text-sm">
          A payment request was sent to <strong>{payment.vpa}</strong>. Open your PayNova app and approve it with your
          UPI PIN.
        </p>
        <SimulateBar onSimulate={onSimulate} busy={busy} />
      </div>
    );
  }
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (vpa.trim()) onPay(vpa.trim().toLowerCase());
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="checkout-vpa">Your UPI ID</Label>
        <Input
          id="checkout-vpa"
          placeholder="name@paynova"
          autoComplete="off"
          autoCapitalize="none"
          value={vpa}
          onChange={(e) => setVpa(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-2" aria-label="Sandbox UPI IDs">
        {SANDBOX_UPI.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setVpa(v)}
            className="rounded-full border border-border px-2.5 py-1 font-mono text-xs hover:border-primary hover:text-primary"
          >
            {v}
          </button>
        ))}
      </div>
      <Button type="submit" className="w-full" disabled={busy || !vpa.trim()}>
        {busy ? "Sending request…" : "Verify and pay"}
      </Button>
      <p className="text-xs text-muted-foreground">
        We send a collect request to this UPI ID; approve it in your PayNova app.
      </p>
      <SimulateBar onSimulate={onSimulate} busy={busy} />
    </form>
  );
}

function UpiQrPanel({
  intent,
  busy,
  payment,
  onStart,
  onSimulate,
}: {
  intent: string;
  busy: boolean;
  payment: GatewayPayment | undefined;
  onStart: () => void;
  onSimulate: (o: Outcome) => void;
}) {
  const waiting = payment && payment.flow === "qr" && payment.status === "pending";
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    setCoarse(typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches);
  }, []);
  return (
    <div className="flex flex-col items-center gap-4">
      {waiting ? (
        <>
          <QrCode value={intent} label="UPI QR code for this order" />
          <p className="text-center text-sm">Scan with any UPI app (try PayNova&apos;s Scan &amp; Pay) to pay this order.</p>
          {coarse && (
            <a href={intent} className="w-full rounded-md bg-primary px-4 py-2 text-center text-sm font-medium text-primary-foreground">
              Open in UPI app
            </a>
          )}
          <Waiting startedAt={null} label="Waiting for payment…" />
        </>
      ) : (
        <>
          <p className="text-center text-sm text-muted-foreground">
            Generate a QR code for this order and scan it from the PayNova app.
          </p>
          <Button className="w-full" onClick={onStart} disabled={busy}>
            Show QR code
          </Button>
        </>
      )}
      <div className="w-full">
        <SimulateBar onSimulate={onSimulate} busy={busy} />
      </div>
    </div>
  );
}

function CardPanel({
  busy,
  payment,
  otpHint,
  onPay,
  onSimulate,
  onError,
}: {
  busy: boolean;
  payment: GatewayPayment | undefined;
  otpHint: string | null;
  orderId: string;
  onPay: (card: { card_number: string; card_expiry: string; card_cvv: string; card_name: string }) => void;
  onSimulate: (o: Outcome) => void;
  onError: (msg: string | null) => void;
}) {
  const qc = useQueryClient();
  const [number, setNumber] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvv, setCvv] = useState("");
  const [name, setName] = useState("");
  const [otp, setOtp] = useState("");
  const submitOtp = useMutation({
    mutationFn: () =>
      publicApi<GatewayPayment>(`${payBase(payment!.id)}/otp`, post({ otp })),
    onSuccess: (p) => {
      onError(null);
      setOtp("");
      qc.setQueryData(["checkout-payment", p.id], p);
    },
    onError: (e) => onError(errMessage(e)),
  });

  if (payment && payment.method === "card" && payment.status === "requires_otp") {
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          submitOtp.mutate();
        }}
      >
        <p className="text-sm">
          Enter the one-time password sent by your card issuer for card ending <strong>{payment.card_last4}</strong>.
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="checkout-otp">One-time password</Label>
          <Input
            id="checkout-otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
          />
          {otpHint && <p className="text-xs text-muted-foreground">Sandbox OTP: {otpHint}</p>}
        </div>
        <Button type="submit" className="w-full" disabled={submitOtp.isPending || otp.length < 4}>
          {submitOtp.isPending ? "Verifying…" : "Submit OTP"}
        </Button>
      </form>
    );
  }
  if (payment && payment.method === "card" && payment.status === "pending") {
    return (
      <div className="space-y-3">
        <Waiting startedAt={null} label="Waiting for the card network…" />
        <SimulateBar onSimulate={onSimulate} busy={busy} />
      </div>
    );
  }
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onPay({ card_number: number.replace(/\s/g, ""), card_expiry: expiry, card_cvv: cvv, card_name: name });
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="card-number">Card number</Label>
        <Input
          id="card-number"
          inputMode="numeric"
          autoComplete="cc-number"
          placeholder="4111 1111 1111 1111"
          value={number}
          onChange={(e) => setNumber(formatCardNumber(e.target.value))}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="card-expiry">Expiry (MM/YY)</Label>
          <Input
            id="card-expiry"
            inputMode="numeric"
            autoComplete="cc-exp"
            placeholder="12/30"
            value={expiry}
            onChange={(e) => setExpiry(formatExpiry(e.target.value))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="card-cvv">CVV</Label>
          <Input
            id="card-cvv"
            inputMode="numeric"
            autoComplete="cc-csc"
            type="password"
            maxLength={4}
            value={cvv}
            onChange={(e) => setCvv(e.target.value.replace(/\D/g, ""))}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="card-name">Name on card</Label>
        <Input id="card-name" autoComplete="cc-name" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <Button type="submit" className="w-full" disabled={busy || number.replace(/\s/g, "").length < 12 || expiry.length < 5 || cvv.length < 3}>
        {busy ? "Processing…" : "Pay with card"}
      </Button>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">Test cards</summary>
        <ul className="mt-2 space-y-1">
          {TEST_CARDS.map((c) => (
            <li key={c.number}>
              <button type="button" className="font-mono hover:text-primary" onClick={() => setNumber(c.number)}>
                {c.number}
              </button>{" "}
              — {c.outcome}
            </li>
          ))}
          <li>Any future expiry and any 3-digit CVV.</li>
        </ul>
      </details>
      <SimulateBar onSimulate={onSimulate} busy={busy} />
    </form>
  );
}

function NetbankingPanel({
  busy,
  onPay,
  onSimulate,
}: {
  busy: boolean;
  onPay: (bank: string) => void;
  onSimulate: (o: Outcome, bank: string) => void;
}) {
  const banks = useQuery({ queryKey: ["public-banks"], queryFn: () => publicApi<Bank[]>("/api/public/banks") });
  const [bank, setBank] = useState<string | null>(null);
  if (banks.isLoading) return <Skeleton className="h-32 w-full" />;
  if (banks.isError) return <ErrorState message="Could not load banks" onRetry={() => void banks.refetch()} />;
  const chosen = bank ?? banks.data?.[0]?.code ?? "AURB";
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Choose your bank</legend>
        <div className="grid gap-2">
          {banks.data?.map((b) => (
            <label
              key={b.code}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm",
                chosen === b.code ? "border-primary bg-primary/5" : "border-border",
              )}
            >
              <input
                type="radio"
                name="nb-bank"
                value={b.code}
                checked={chosen === b.code}
                onChange={() => setBank(b.code)}
                className="accent-[var(--primary)]"
              />
              <span className="font-medium">{b.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Button className="w-full" disabled={busy} onClick={() => onPay(chosen)}>
        {busy ? "Redirecting…" : "Continue to bank"}
      </Button>
      <p className="text-xs text-muted-foreground">
        You will sign in to your bank&apos;s net-banking (customer ID, password and OTP) and approve the payment there.
      </p>
      <SimulateBar onSimulate={(o) => onSimulate(o, chosen)} busy={busy} />
    </div>
  );
}
