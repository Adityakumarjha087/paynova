"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, BadgeCheck, Building2, CreditCard, FlaskConical, Lock, QrCode as QrIcon, RotateCcw, ScanLine, ShieldCheck, Smartphone } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Logo } from "@/components/brand";
import { DemoPhoneLink } from "@/components/app/otp-login";
import { CountUp, MoneyFlow, OutcomeMark, type FlowStage } from "@/components/motion/payment-anim";
import { FadeIn } from "@/components/motion/transitions";
import { QrCode } from "@/components/qr-code";
import { ThemeToggle } from "@/components/theme-toggle";
import { Avatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState, Skeleton, Spinner } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/input";
import { ApiError, post, publicApi } from "@/lib/api";
import { MOBILE_RE, rupees } from "@/lib/format";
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
const BANK_TILE: Record<string, string> = {
  AURB: "linear-gradient(135deg, #312e81, #7c3aed)",
  MERB: "linear-gradient(135deg, #0f2238, #2f5d8a)",
  KAVB: "linear-gradient(135deg, #0f3d24, #3f8f4f)",
};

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
        <div className="grid gap-5 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]" role="status" aria-label="Loading checkout">
          <Skeleton className="h-40 w-full rounded-3xl md:h-[420px]" />
          <Skeleton className="h-[420px] w-full rounded-3xl" />
        </div>
      </Shell>
    );
  }
  if (view.isError || !view.data) {
    return (
      <Shell>
        <div className="mx-auto max-w-md">
          <ErrorState message={view.error ? errMessage(view.error) : "Order not found"} onRetry={() => void view.refetch()} />
        </div>
      </Shell>
    );
  }
  const { order, merchant } = view.data;
  const busy = pay.isPending || simulate.isPending;
  const methodLabel = METHODS.find((m) => m.id === method)?.label ?? "";

  return (
    <Shell>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <OrderSummary order={order} merchant={merchant} />

        <div className="min-w-0">
          {current && CAPTURED_STATES.has(current.status) ? (
            <ResultCard outcome="success" title="Payment successful" payment={current} amount={order.amount}>
              {redirectTo ? (
                <RedirectProgress />
              ) : (
                <p className="text-sm text-muted-foreground">You can close this page.</p>
              )}
            </ResultCard>
          ) : current && current.status === "failed" ? (
            <ResultCard outcome="failure" title="Payment failed" payment={current}>
              <p
                className="max-w-xs rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                data-testid="checkout-error"
              >
                {current.error_description ?? "The payment could not be completed."}
              </p>
              <Button onClick={reset} size="lg" className="mt-1 w-full max-w-xs">
                <RotateCcw className="h-4 w-4" aria-hidden /> Try again
              </Button>
            </ResultCard>
          ) : order.status === "paid" ? (
            <ResultCard outcome="success" title="This order is already paid" />
          ) : (
            <Card className="relative overflow-hidden shadow-[var(--shadow-lift)] dark:shadow-none">
              <div className="border-b border-border/70 px-5 pb-3 pt-5">
                <h1 className="text-base font-bold tracking-tight">Choose a payment method</h1>
                <p className="text-xs text-muted-foreground">All methods run in the PayNova sandbox.</p>
              </div>
              <div role="tablist" aria-label="Payment method" className="grid grid-cols-4 gap-1.5 p-3">
                {METHODS.map(({ id, label, icon: Icon }) => {
                  const selected = method === id;
                  return (
                    <button
                      key={id}
                      role="tab"
                      type="button"
                      aria-selected={selected}
                      aria-controls={`panel-${id}`}
                      id={`tab-${id}`}
                      disabled={!!current && PENDING_STATES.has(current.status)}
                      onClick={() => {
                        setMethod(id);
                        setFormError(null);
                      }}
                      className={cn(
                        "relative flex flex-col items-center gap-1.5 rounded-xl border px-1 py-2.5 text-[11px] font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-60 sm:text-xs",
                        selected
                          ? "border-primary/50 bg-primary/8 text-primary shadow-[var(--shadow-glow)]"
                          : "border-border/70 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
                          selected ? "bg-primary text-primary-foreground" : "bg-muted",
                        )}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      {label}
                    </button>
                  );
                })}
              </div>
              <CardContent className="relative p-5 pt-2" role="tabpanel" id={`panel-${method}`} aria-labelledby={`tab-${method}`}>
                <FadeIn key={method} y={6}>
                  {method === "upi_collect" && (
                    <UpiCollectPanel
                      busy={busy}
                      payment={current}
                      startedAt={startedAt}
                      merchantName={merchant.name ?? "Merchant"}
                      onPay={(vpa) => pay.mutate({ method: "upi_collect", vpa })}
                      onSimulate={(o) => runSimulation(o, { method: "upi_collect", vpa: "success@paynova" })}
                    />
                  )}
                  {method === "upi_qr" && (
                    <UpiQrPanel
                      intent={view.data.upi_intent}
                      amount={order.amount}
                      vpa={merchant.vpa}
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
                </FadeIn>
                {formError && (
                  <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    {formError}
                  </p>
                )}
              </CardContent>
              <AnimatePresence>
                {busy && (
                  <motion.div
                    key="processing"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="glass absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 p-6 text-center"
                    role="status"
                    aria-live="polite"
                  >
                    <ProcessingRing />
                    <div>
                      <p className="font-semibold">Processing your {methodLabel} payment…</p>
                      <p className="text-xs text-muted-foreground">Please don&apos;t close or refresh this page.</p>
                    </div>
                    <div className="w-full max-w-xs">
                      <MoneyFlow stages={flowStages(merchant.name)} reached={1} label="Payment processing" />
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </Card>
          )}
        </div>
      </div>
    </Shell>
  );
}

function flowStages(merchantName: string | null): FlowStage[] {
  return [
    { key: "payer", label: "You" },
    { key: "switch", label: "PayNova" },
    { key: "payee", label: merchantName?.split(" ").slice(0, 2).join(" ") || "Merchant" },
  ];
}

function OrderSummary({ order, merchant }: { order: CheckoutView["order"]; merchant: CheckoutView["merchant"] }) {
  const name = merchant.name ?? "Merchant";
  return (
    <aside
      aria-label="Order summary"
      className="bg-hero relative isolate overflow-hidden rounded-3xl p-5 text-white shadow-[var(--shadow-lift)] sm:p-6 md:sticky md:top-6 md:min-h-[420px]"
    >
      <div aria-hidden className="absolute -right-16 -top-16 -z-10 h-56 w-56 rounded-full bg-white/10 blur-2xl" />
      <div aria-hidden className="bg-dots absolute inset-0 -z-10 opacity-20" />
      <div className="flex items-center gap-3">
        <Avatar name={name} size="lg" className="ring-white/30" />
        <div className="min-w-0">
          <p className="text-xs text-white/70">Paying</p>
          <p className="truncate text-lg font-bold leading-tight" data-testid="checkout-merchant">
            {name}
          </p>
          <p className="flex items-center gap-1 truncate text-xs text-white/75">
            <BadgeCheck className="h-3.5 w-3.5 shrink-0" aria-hidden /> {merchant.vpa}
          </p>
        </div>
      </div>

      <div className="mt-6 md:mt-10">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/70">Amount to pay</p>
        <p className="mt-1 text-4xl font-extrabold tracking-tight tabular-nums sm:text-5xl" data-testid="checkout-amount">
          {rupees(order.amount)}
        </p>
      </div>

      <dl className="mt-5 grid gap-2 rounded-2xl bg-white/10 p-3 text-xs ring-1 ring-white/15 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-white/70">Order</dt>
          <dd className="truncate font-mono">{order.receipt ?? order.id}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-white/70">Reference</dt>
          <dd className="truncate font-mono">{order.id}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-white/70">Currency</dt>
          <dd className="font-semibold">{order.currency}</dd>
        </div>
      </dl>

      <ul className="mt-5 hidden flex-wrap gap-2 text-[11px] font-semibold md:flex" aria-label="Trust badges">
        <li className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1">
          <Lock className="h-3 w-3" aria-hidden /> Encrypted in transit
        </li>
        <li className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1">
          <ShieldCheck className="h-3 w-3" aria-hidden /> Signed callbacks
        </li>
        <li className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1">
          <FlaskConical className="h-3 w-3" aria-hidden /> Sandbox money
        </li>
      </ul>
    </aside>
  );
}

function ProcessingRing() {
  return (
    <span className="relative flex h-16 w-16 items-center justify-center" aria-hidden>
      <span className="absolute inset-0 rounded-full border-4 border-primary/15" />
      <span className="absolute inset-0 animate-spin rounded-full border-4 border-transparent border-t-primary border-r-brand-3" />
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Lock className="h-4 w-4" />
      </span>
    </span>
  );
}

function RedirectProgress() {
  return (
    <div className="flex w-full max-w-xs flex-col items-center gap-2">
      <Spinner label="Returning to the merchant…" />
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
        <motion.div
          className="h-full rounded-full bg-gradient-to-r from-primary to-brand-3"
          initial={{ width: "0%" }}
          animate={{ width: "100%" }}
          transition={{ duration: 1.5, ease: "linear" }}
        />
      </div>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-mesh min-h-screen">
      <div className="no-print w-full bg-accent px-3 py-1 text-center text-xs font-semibold text-accent-foreground" role="note">
        Sandbox — no real money. Test values only.
      </div>
      <div className="mx-auto max-w-4xl px-4 py-6 sm:py-10">
        <header className="mb-5 flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">
            <Logo />
            <span className="rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-primary">
              Checkout
            </span>
          </span>
          <ThemeToggle />
        </header>
        <main>{children}</main>
        <footer className="mt-8 flex flex-col items-center gap-2 text-xs text-muted-foreground">
          <p className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/80 px-3 py-1.5 font-semibold text-foreground/80 shadow-[var(--shadow-soft)]">
            <ShieldCheck className="h-3.5 w-3.5 text-success" aria-hidden /> Secured by PayNova Checkout · Sandbox
          </p>
          <p>Test credentials only — no card, bank or UPI data leaves the simulation.</p>
        </footer>
      </div>
    </div>
  );
}

function ResultCard({
  outcome,
  title,
  payment,
  amount,
  children,
}: {
  outcome: "success" | "failure";
  title: string;
  payment?: GatewayPayment;
  amount?: number;
  children?: React.ReactNode;
}) {
  return (
    <Card className="relative overflow-hidden shadow-[var(--shadow-lift)] dark:shadow-none">
      <div
        aria-hidden
        className={cn(
          "absolute inset-x-0 top-0 h-40 -z-0",
          outcome === "success"
            ? "bg-gradient-to-b from-success/12 to-transparent"
            : "bg-gradient-to-b from-destructive/10 to-transparent",
        )}
      />
      <CardContent className="relative flex flex-col items-center gap-3 p-6 text-center sm:p-8" data-testid={`checkout-${outcome}`}>
        <OutcomeMark outcome={outcome} size={84} />
        <h1 className="text-xl font-bold tracking-tight" role="status">
          {title}
        </h1>
        {outcome === "success" && amount != null && (
          <p className="text-3xl font-extrabold tracking-tight text-success">
            <CountUp value={amount} format={rupees} duration={0.8} />
          </p>
        )}
        {payment && (
          <p className="rounded-full bg-muted px-3 py-1 font-mono text-xs text-muted-foreground" data-testid="checkout-payment-id">
            {payment.id}
          </p>
        )}
        {children}
      </CardContent>
    </Card>
  );
}

function SimulateBar({ onSimulate, busy }: { onSimulate: (o: Outcome) => void; busy: boolean }) {
  const tone = { success: "hover:border-success/50 hover:text-success", failure: "hover:border-destructive/50 hover:text-destructive", timeout: "hover:border-warning/50 hover:text-warning" };
  return (
    <div className="mt-5 rounded-2xl border border-dashed border-border bg-muted/30 p-3">
      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
        <FlaskConical className="h-3.5 w-3.5" aria-hidden /> Sandbox controls
      </p>
      <div className="flex flex-wrap gap-2">
        {(["success", "failure", "timeout"] as const).map((o) => (
          <Button key={o} type="button" variant="outline" size="sm" className={tone[o]} disabled={busy} onClick={() => onSimulate(o)}>
            Simulate {o}
          </Button>
        ))}
      </div>
    </div>
  );
}

function Waiting({ startedAt, label, merchantName, reached = 1 }: { startedAt: number | null; label: string; merchantName?: string; reached?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, UPI_WINDOW_SECONDS - Math.floor((now - (startedAt ?? now)) / 1000));
  const mm = String(Math.floor(left / 60)).padStart(1, "0");
  const ss = String(left % 60).padStart(2, "0");
  const pct = startedAt ? (left / UPI_WINDOW_SECONDS) * 100 : 100;
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-primary/15 bg-primary/5 p-5 text-center" aria-live="polite">
      <ProcessingRing />
      <p role="status" className="font-semibold">
        {label}
      </p>
      <div className="w-full">
        <MoneyFlow stages={flowStages(merchantName ?? null)} reached={reached} label="Payment progress" />
      </div>
      <div className="flex w-full max-w-[220px] flex-col items-center gap-1">
        <p className="text-xs text-muted-foreground">
          Time remaining <span className="font-mono font-semibold text-foreground">{mm}:{ss}</span>
        </p>
        {startedAt && (
          <div className="h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-primary transition-[width] duration-1000 ease-linear" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
    </div>
  );
}

function UpiCollectPanel({
  busy,
  payment,
  startedAt,
  merchantName,
  onPay,
  onSimulate,
}: {
  busy: boolean;
  payment: GatewayPayment | undefined;
  startedAt: number | null;
  merchantName: string;
  onPay: (vpa: string) => void;
  onSimulate: (o: Outcome) => void;
}) {
  const [vpa, setVpa] = useState("");
  const waiting = payment && payment.method === "upi" && payment.flow === "collect" && payment.status === "pending";
  if (waiting) {
    return (
      <div className="space-y-3">
        <Waiting startedAt={startedAt} label="Waiting for approval…" merchantName={merchantName} />
        <p className="text-center text-sm text-muted-foreground">
          A payment request was sent to <strong>{payment.vpa}</strong>. Open your PayNova app and approve it with your
          UPI PIN.
        </p>
        <SimulateBar onSimulate={onSimulate} busy={busy} />
      </div>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (vpa.trim()) onPay(vpa.trim().toLowerCase());
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="checkout-vpa">Your UPI ID</Label>
        <div className="relative">
          <Smartphone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            id="checkout-vpa"
            placeholder="name@paynova"
            autoComplete="off"
            autoCapitalize="none"
            className="pl-10 font-mono"
            value={vpa}
            onChange={(e) => setVpa(e.target.value)}
          />
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Sandbox UPI IDs</p>
        <div className="flex flex-wrap gap-2" aria-label="Sandbox UPI IDs">
          {SANDBOX_UPI.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setVpa(v)}
              aria-pressed={vpa === v}
              className={cn(
                "rounded-full border px-3 py-1 font-mono text-xs transition-colors",
                vpa === v ? "border-primary bg-primary/10 text-primary" : "border-border bg-card hover:border-primary/50 hover:text-primary",
              )}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      <Button type="submit" size="lg" className="w-full" disabled={busy || !vpa.trim()}>
        {busy ? "Sending request…" : "Verify and pay"}
      </Button>
      <p className="text-xs text-muted-foreground">
        We send a collect request to this UPI ID; approve it in your PayNova app with your UPI PIN.
      </p>
      <SimulateBar onSimulate={onSimulate} busy={busy} />
    </form>
  );
}

function UpiQrPanel({
  intent,
  amount,
  vpa,
  busy,
  payment,
  onStart,
  onSimulate,
}: {
  intent: string;
  amount: number;
  vpa: string;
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
          <div className="relative rounded-3xl bg-gradient-to-br from-primary/25 via-brand-3/15 to-brand-2/25 p-[2px] shadow-[var(--shadow-lift)]">
            <div className="relative overflow-hidden rounded-[calc(1.5rem-2px)] bg-white p-3">
              <QrCode value={intent} label="UPI QR code for this order" />
              <motion.span
                aria-hidden
                className="pointer-events-none absolute inset-x-3 h-0.5 rounded-full bg-gradient-to-r from-transparent via-primary to-transparent shadow-[0_0_12px_var(--primary)]"
                initial={{ top: "8%" }}
                animate={{ top: ["8%", "90%", "8%"] }}
                transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
              />
              {["left-1 top-1 border-l-4 border-t-4 rounded-tl-xl", "right-1 top-1 border-r-4 border-t-4 rounded-tr-xl", "left-1 bottom-1 border-l-4 border-b-4 rounded-bl-xl", "right-1 bottom-1 border-r-4 border-b-4 rounded-br-xl"].map((c) => (
                <span key={c} aria-hidden className={cn("pointer-events-none absolute h-6 w-6 border-primary", c)} />
              ))}
            </div>
          </div>
          <div className="text-center">
            <p className="text-2xl font-extrabold tabular-nums">{rupees(amount)}</p>
            <p className="font-mono text-xs text-muted-foreground">{vpa}</p>
          </div>
          <p className="flex items-center gap-1.5 text-center text-sm text-muted-foreground">
            <ScanLine className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            Scan with any UPI app (try PayNova&apos;s Scan &amp; Pay) to pay this order.
          </p>
          {coarse && (
            <a href={intent} className={cn(buttonVariants({ size: "lg" }), "w-full")}>
              Open in UPI app
            </a>
          )}
          <div className="w-full">
            <Waiting startedAt={null} label="Waiting for payment…" />
          </div>
        </>
      ) : (
        <>
          <div aria-hidden className="relative flex h-40 w-40 items-center justify-center rounded-3xl border-2 border-dashed border-primary/30 bg-primary/5">
            <QrIcon className="h-16 w-16 text-primary/60" strokeWidth={1.3} />
            <span className="absolute -right-2 -top-2 rounded-full bg-brand-2 px-2 py-0.5 text-[10px] font-bold text-[#2b1a00] shadow">UPI</span>
          </div>
          <p className="text-center text-sm text-muted-foreground">
            Generate a QR code for this order and scan it from the PayNova app.
          </p>
          <Button className="w-full" size="lg" onClick={onStart} disabled={busy}>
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
  onPay: (card: { card_number: string; card_expiry: string; card_cvv: string; card_name: string; contact?: string }) => void;
  onSimulate: (o: Outcome) => void;
  onError: (msg: string | null) => void;
}) {
  const qc = useQueryClient();
  const [number, setNumber] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvv, setCvv] = useState("");
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [otp, setOtp] = useState("");
  const contactOk = contact === "" || MOBILE_RE.test(contact);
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
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submitOtp.mutate();
        }}
      >
        <div className="flex items-start gap-3 rounded-2xl bg-primary/5 p-3">
          <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div>
            <p className="text-sm font-semibold">Card issuer verification</p>
            <p className="text-sm text-muted-foreground">
              Enter the one-time password sent by your card issuer for card ending <strong className="text-foreground">{payment.card_last4}</strong>.
            </p>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="checkout-otp">One-time password</Label>
          <Input
            id="checkout-otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            className="h-14 text-center font-mono text-2xl tracking-[0.5em]"
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
          />
          {otpHint && (
            <p className="text-xs text-muted-foreground">
              Sandbox OTP: <span className="font-mono font-semibold text-foreground">{otpHint}</span>
            </p>
          )}
        </div>
        <DemoPhoneLink mobile={MOBILE_RE.test(contact) ? contact : undefined} />
        <Button type="submit" size="lg" className="w-full" disabled={submitOtp.isPending || otp.length < 4}>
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
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!contactOk) return;
        onPay({
          card_number: number.replace(/\s/g, ""),
          card_expiry: expiry,
          card_cvv: cvv,
          card_name: name,
          ...(contact ? { contact } : {}),
        });
      }}
    >
      <CardPreview number={number} expiry={expiry} name={name} />
      <div className="space-y-1.5">
        <Label htmlFor="card-number">Card number</Label>
        <Input
          id="card-number"
          inputMode="numeric"
          autoComplete="cc-number"
          placeholder="4111 1111 1111 1111"
          className="font-mono tracking-wider"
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
      <div className="space-y-1.5">
        <Label htmlFor="card-contact">Mobile for SMS receipt (optional)</Label>
        <Input
          id="card-contact"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          placeholder="98765 00001"
          maxLength={10}
          value={contact}
          onChange={(e) => setContact(e.target.value.replace(/\D/g, "").slice(0, 10))}
          aria-invalid={!contactOk}
          aria-describedby="card-contact-hint"
        />
        <p id="card-contact-hint" className={cn("text-xs", contactOk ? "text-muted-foreground" : "text-destructive")}>
          {contactOk ? "We text the card OTP and receipt to the demo phone." : "Enter a valid 10-digit mobile number starting with 6–9."}
        </p>
      </div>
      <Button type="submit" size="lg" className="w-full" disabled={busy || number.replace(/\s/g, "").length < 12 || expiry.length < 5 || cvv.length < 3 || !contactOk}>
        {busy ? "Processing…" : "Pay with card"}
      </Button>
      <details className="group rounded-xl border border-border/70 px-3 py-2 text-xs text-muted-foreground">
        <summary className="cursor-pointer font-semibold text-foreground/80">Test cards</summary>
        <ul className="mt-2 space-y-1.5">
          {TEST_CARDS.map((c) => (
            <li key={c.number} className="flex flex-wrap items-center gap-x-2">
              <button type="button" className="rounded font-mono text-foreground hover:text-primary" onClick={() => setNumber(c.number)}>
                {c.number}
              </button>
              <span>— {c.outcome}</span>
            </li>
          ))}
          <li>Any future expiry and any 3-digit CVV.</li>
        </ul>
      </details>
      <SimulateBar onSimulate={onSimulate} busy={busy} />
    </form>
  );
}

/** Live preview of the card being typed (decorative; the form fields carry the data). */
function CardPreview({ number, expiry, name }: { number: string; expiry: string; name: string }) {
  const digits = number.replace(/\s/g, "");
  const network = digits.startsWith("4") ? "VISA" : digits.startsWith("5") ? "MASTERCARD" : digits.startsWith("6") ? "RUPAY" : "CARD";
  const shown = (digits + "•".repeat(Math.max(0, 16 - digits.length))).slice(0, 16).replace(/(.{4})(?=.)/g, "$1 ");
  return (
    <div aria-hidden className="mx-auto w-full max-w-[320px] [perspective:800px]">
      <motion.div
        className="relative aspect-[1.586] overflow-hidden rounded-2xl p-4 text-white shadow-[var(--shadow-lift)]"
        style={{ background: "linear-gradient(135deg, #0f172a, #1e3a4c 50%, #0b6e62)" }}
        initial={{ rotateX: 8, opacity: 0 }}
        animate={{ rotateX: 0, opacity: 1 }}
        transition={{ duration: 0.4 }}
      >
        <span className="absolute -right-10 -top-10 h-36 w-36 rounded-full bg-white/10" />
        <span className="absolute -bottom-16 -left-6 h-40 w-40 rounded-full bg-[#f2a71b]/15" />
        <div className="relative flex items-center justify-between">
          <span className="h-7 w-10 rounded-md bg-gradient-to-br from-[#f7e7a1] via-[#e2c25e] to-[#b8902a]" />
          <span className="text-xs font-black italic tracking-wider">{network}</span>
        </div>
        <p className="relative mt-5 font-mono text-[clamp(0.95rem,4.6vw,1.2rem)] tracking-[0.14em]">{shown}</p>
        <div className="relative mt-3 flex items-end justify-between gap-3 text-[10px] uppercase">
          <span className="min-w-0">
            <span className="block text-white/60">Card holder</span>
            <span className="block truncate text-xs font-semibold tracking-wide">{name || "Your name"}</span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-white/60">Expires</span>
            <span className="block font-mono text-xs font-semibold">{expiry || "MM/YY"}</span>
          </span>
        </div>
      </motion.div>
    </div>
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
                "flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary",
                chosen === b.code ? "border-primary bg-primary/5" : "border-border hover:border-primary/40",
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
              <span
                aria-hidden
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white"
                style={{ background: BANK_TILE[b.code] ?? "var(--primary)" }}
              >
                {b.name.slice(0, 1)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{b.name}</span>
                <span className="block font-mono text-[11px] text-muted-foreground">{b.code}</span>
              </span>
              {chosen === b.code && <BadgeCheck className="h-5 w-5 shrink-0 text-primary" aria-hidden />}
            </label>
          ))}
        </div>
      </fieldset>
      <Button className="w-full" size="lg" disabled={busy} onClick={() => onPay(chosen)}>
        {busy ? "Redirecting…" : "Continue to bank"}
      </Button>
      <p className="text-xs text-muted-foreground">
        You will sign in to your bank&apos;s net-banking (customer ID, password and OTP) and approve the payment there.
      </p>
      <SimulateBar onSimulate={(o) => onSimulate(o, chosen)} busy={busy} />
    </div>
  );
}
