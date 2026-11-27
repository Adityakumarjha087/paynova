"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CreditCard, IndianRupee, KeyRound, Landmark, QrCode, RotateCcw, Smartphone, TrendingUp, Wallet, Webhook, XCircle } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, StatCard } from "@/components/ui/card";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/input";
import { ApiError, del, post } from "@/lib/api";
import { cn } from "@/lib/utils";
import { rupees, toPaise } from "@/lib/format";
import type { GatewayOrder, GatewayPayment } from "@/lib/types";
import { epochToDate, merchantApi, SecretOnce, Table } from "./common";

interface Overview {
  merchant: { name: string | null; vpa: string; category: string | null };
  captured_count: number;
  captured_paise: number;
  refunded_paise: number;
  failed_count: number;
  success_rate: number | null;
  by_method: Record<string, number>;
}
interface Refund {
  id: string;
  payment_id: string;
  amount: number;
  status: string;
  created_at: number;
}
interface Settlement {
  id: string;
  date: string;
  payments: number;
  gross: number;
  refunds: number;
  fees: number;
  net: number;
  status: string;
}
interface ApiKey {
  id: string;
  key_id: string;
  mode: string;
  status: string;
  created_at: string;
}
interface Webhook {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  secret_hint: string;
}
interface Delivery {
  id: string;
  event_id: string;
  event: string;
  url: string;
  status: string;
  attempts: number;
  last_status_code: number | null;
  last_error: string | null;
  next_attempt_at: string | null;
  created_at: string;
}

export const WEBHOOK_EVENTS = ["payment.captured", "payment.failed", "order.paid", "refund.processed"];

function msg(e: unknown) {
  return e instanceof ApiError ? e.message : "Request failed";
}

function Loading({ error, retry }: { error?: unknown; retry: () => void }) {
  if (error) return <ErrorState message={msg(error)} onRetry={retry} />;
  return (
    <div className="space-y-3" aria-busy="true">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-14 w-full" />
    </div>
  );
}

const METHOD_ICONS: Record<string, typeof CreditCard> = { card: CreditCard, upi: Smartphone, netbanking: Landmark, wallet: Wallet, qr: QrCode };
const METHOD_COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];

export function OverviewTab() {
  const q = useQuery({ queryKey: ["m-overview"], queryFn: () => merchantApi<Overview>("/overview") });
  if (!q.data) return <Loading error={q.error} retry={() => void q.refetch()} />;
  const d = q.data;
  const methods = Object.entries(d.by_method).sort((x, y) => y[1] - x[1]);
  const methodTotal = methods.reduce((sum, [, c]) => sum + c, 0);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Captured volume" value={rupees(d.captured_paise)} icon={<IndianRupee className="h-5 w-5" />} tone="brand" className="col-span-2 lg:col-span-1" />
        <StatCard label="Captured payments" value={String(d.captured_count)} icon={<TrendingUp className="h-5 w-5" />} tone="emerald" />
        <StatCard label="Refunded" value={rupees(d.refunded_paise)} icon={<RotateCcw className="h-5 w-5" />} tone="amber" />
        <StatCard
          label="Success rate"
          value={d.success_rate == null ? "—" : `${d.success_rate}%`}
          hint={`${d.failed_count} failed`}
          icon={<CheckCircle2 className="h-5 w-5" />}
          tone="violet"
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Payment methods</CardTitle>
            <CardDescription>Share of captured payments by method.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {methods.length === 0 && <p className="text-muted-foreground">No captured payments yet.</p>}
            {methods.map(([m, c], i) => {
              const Icon = METHOD_ICONS[m] ?? CreditCard;
              const pct = methodTotal ? Math.round((c / methodTotal) * 100) : 0;
              const color = METHOD_COLORS[i % METHOD_COLORS.length];
              return (
                <div key={m}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className={cn("flex items-center gap-2 font-medium", m.length <= 3 ? "uppercase" : "capitalize")}>
                      <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-lg bg-muted text-foreground/80">
                        <Icon className="h-4 w-4" />
                      </span>
                      {m}: <strong>{c}</strong>
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-muted-foreground">{pct}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <motion.div
                      className="h-full rounded-full"
                      style={{ background: `linear-gradient(90deg, color-mix(in oklab, ${color} 70%, transparent), ${color})` }}
                      initial={{ width: 0 }}
                      animate={{ width: `${pct}%` }}
                      transition={{ duration: 0.7, delay: 0.1 + i * 0.08, ease: [0.16, 1, 0.3, 1] }}
                    />
                  </div>
                </div>
              );
            })}
            <p className="flex items-center gap-2 border-t border-border pt-3 text-muted-foreground">
              <XCircle className="h-4 w-4 text-destructive" aria-hidden /> failed: <strong className="text-foreground">{d.failed_count}</strong>
            </p>
          </CardContent>
        </Card>
        <Card className="relative overflow-hidden">
          <CardHeader>
            <CardTitle>Your sandbox</CardTitle>
            <CardDescription>Everything here runs on simulated money.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/60 px-3 py-2">
                <dt className="text-muted-foreground">Settlement UPI ID</dt>
                <dd className="break-all font-mono text-xs font-semibold">{d.merchant.vpa}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/60 px-3 py-2">
                <dt className="text-muted-foreground">Category</dt>
                <dd className="font-semibold capitalize">{d.merchant.category ?? "—"}</dd>
              </div>
            </dl>
            <ul className="mt-4 space-y-2 text-xs text-muted-foreground">
              <li className="flex items-center gap-2"><KeyRound className="h-3.5 w-3.5 text-primary" aria-hidden /> Create keys under API keys</li>
              <li className="flex items-center gap-2"><Webhook className="h-3.5 w-3.5 text-primary" aria-hidden /> Add an endpoint under Webhooks</li>
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function OrdersTab() {
  const q = useQuery({ queryKey: ["m-orders"], queryFn: () => merchantApi<GatewayOrder[]>("/orders") });
  if (!q.data) return <Loading error={q.error} retry={() => void q.refetch()} />;
  return (
    <Table head={["Order", "Receipt", "Amount", "Status", "Attempts", "Created"]} empty={q.data.length === 0}>
      {q.data.map((o) => (
        <tr key={o.id}>
          <td className="px-3 py-2 font-mono text-xs">{o.id}</td>
          <td className="px-3 py-2">{o.receipt ?? "—"}</td>
          <td className="whitespace-nowrap px-3 py-2 font-semibold tabular-nums">{rupees(o.amount)}</td>
          <td className="px-3 py-2"><StatusBadge status={o.status} /></td>
          <td className="px-3 py-2">{o.attempts}</td>
          <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{epochToDate(o.created_at)}</td>
        </tr>
      ))}
    </Table>
  );
}

export function RefundDialog({ payment, onClose }: { payment: GatewayPayment; onClose: () => void }) {
  const qc = useQueryClient();
  const refundable = payment.amount - payment.amount_refunded;
  const [mode, setMode] = useState<"full" | "partial">("full");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (paise: number | null) =>
      merchantApi<Refund>(`/payments/${payment.id}/refund`, post(paise == null ? {} : { amount: paise })),
    onSuccess: (r) => {
      toast.success(`Refund ${r.id} processed (${rupees(r.amount)})`);
      void qc.invalidateQueries({ queryKey: ["m-payments"] });
      void qc.invalidateQueries({ queryKey: ["m-refunds"] });
      void qc.invalidateQueries({ queryKey: ["m-overview"] });
      onClose();
    },
    onError: (e) => setError(msg(e)),
  });
  const submit = () => {
    setError(null);
    if (mode === "full") return m.mutate(null);
    const paise = toPaise(amount);
    if (paise == null) return setError("Enter a valid amount");
    if (paise > refundable) return setError(`At most ${rupees(refundable)} can be refunded`);
    m.mutate(paise);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="refund-title"
        className="animate-fade-up w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-[var(--shadow-lift)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <span aria-hidden className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <RotateCcw className="h-5 w-5" />
        </span>
        <h2 id="refund-title" className="text-lg font-bold tracking-tight">Refund payment</h2>
        <p className="mt-1 font-mono text-xs text-muted-foreground">{payment.id}</p>
        <p className="mt-3 flex items-center justify-between rounded-xl bg-muted/60 px-3 py-2 text-sm">Refundable: <strong className="tabular-nums">{rupees(refundable)}</strong></p>
        <fieldset className="mt-3 space-y-2 text-sm">
          <legend className="sr-only">Refund type</legend>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-border px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input type="radio" className="accent-[var(--primary)]" name="refund-mode" checked={mode === "full"} onChange={() => setMode("full")} /> Full refund
          </label>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-border px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input type="radio" className="accent-[var(--primary)]" name="refund-mode" checked={mode === "partial"} onChange={() => setMode("partial")} /> Partial refund
          </label>
        </fieldset>
        {mode === "partial" && (
          <div className="mt-3 space-y-1.5">
            <Label htmlFor="refund-amount">Refund amount (₹)</Label>
            <Input id="refund-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </div>
        )}
        {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={m.isPending}>{m.isPending ? "Refunding…" : "Confirm refund"}</Button>
        </div>
      </div>
    </div>
  );
}

export function PaymentsTab() {
  const q = useQuery({ queryKey: ["m-payments"], queryFn: () => merchantApi<GatewayPayment[]>("/payments") });
  const [refunding, setRefunding] = useState<GatewayPayment | null>(null);
  if (!q.data) return <Loading error={q.error} retry={() => void q.refetch()} />;
  return (
    <>
      <Table head={["Payment", "Order", "Method", "Amount", "Refunded", "Status", "Created", ""]} empty={q.data.length === 0}>
        {q.data.map((p) => {
          const canRefund = ["captured", "partially_refunded"].includes(p.status);
          return (
            <tr key={p.id}>
              <td className="px-3 py-2 font-mono text-xs">{p.id}</td>
              <td className="px-3 py-2 font-mono text-xs">{p.order_id}</td>
              <td className="px-3 py-2">{p.method}{p.card_last4 ? ` ··${p.card_last4}` : p.vpa ? ` · ${p.vpa}` : p.bank ? ` · ${p.bank}` : ""}</td>
              <td className="whitespace-nowrap px-3 py-2 font-semibold tabular-nums">{rupees(p.amount)}</td>
              <td className="px-3 py-2 tabular-nums">{p.amount_refunded ? rupees(p.amount_refunded) : "—"}</td>
              <td className="px-3 py-2"><StatusBadge status={p.status} /></td>
              <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{epochToDate(p.created_at)}</td>
              <td className="px-3 py-2">
                {canRefund && (
                  <Button size="sm" variant="outline" onClick={() => setRefunding(p)} aria-label={`Refund ${p.id}`}>
                    Refund
                  </Button>
                )}
              </td>
            </tr>
          );
        })}
      </Table>
      {refunding && <RefundDialog payment={refunding} onClose={() => setRefunding(null)} />}
    </>
  );
}

export function RefundsTab() {
  const q = useQuery({ queryKey: ["m-refunds"], queryFn: () => merchantApi<Refund[]>("/refunds") });
  if (!q.data) return <Loading error={q.error} retry={() => void q.refetch()} />;
  return (
    <Table head={["Refund", "Payment", "Amount", "Status", "Created"]} empty={q.data.length === 0}>
      {q.data.map((r) => (
        <tr key={r.id}>
          <td className="px-3 py-2 font-mono text-xs">{r.id}</td>
          <td className="px-3 py-2 font-mono text-xs">{r.payment_id}</td>
          <td className="px-3 py-2 tabular-nums">{rupees(r.amount)}</td>
          <td className="px-3 py-2"><StatusBadge status={r.status} /></td>
          <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{epochToDate(r.created_at)}</td>
        </tr>
      ))}
    </Table>
  );
}

export function SettlementsTab() {
  const q = useQuery({ queryKey: ["m-settlements"], queryFn: () => merchantApi<Settlement[]>("/settlements") });
  if (!q.data) return <Loading error={q.error} retry={() => void q.refetch()} />;
  return (
    <div className="space-y-3">
      <p className="rounded-xl border border-border bg-card/60 px-3 py-2 text-xs text-muted-foreground">
        Sandbox settles to your linked bank account at capture (T+0) with zero fees; this view groups it by day.
      </p>
      <Table head={["Settlement", "Date", "Payments", "Gross", "Refunds", "Fees", "Net", "Status"]} empty={q.data.length === 0}>
        {q.data.map((s) => (
          <tr key={s.id}>
            <td className="px-3 py-2 font-mono text-xs">{s.id}</td>
            <td className="px-3 py-2">{s.date}</td>
            <td className="px-3 py-2">{s.payments}</td>
            <td className="px-3 py-2 tabular-nums">{rupees(s.gross)}</td>
            <td className="px-3 py-2 tabular-nums">{rupees(s.refunds)}</td>
            <td className="px-3 py-2 tabular-nums">{rupees(s.fees)}</td>
            <td className="whitespace-nowrap px-3 py-2 font-bold tabular-nums text-success">{rupees(s.net)}</td>
            <td className="px-3 py-2"><StatusBadge status={s.status === "settled" ? "processed" : s.status} /></td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

export function KeysTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["m-keys"], queryFn: () => merchantApi<ApiKey[]>("/keys") });
  const [secret, setSecret] = useState<{ key_id: string; key_secret: string } | null>(null);
  const create = useMutation({
    mutationFn: () => merchantApi<{ key_id: string; key_secret: string }>("/keys", post()),
    onSuccess: (k) => {
      setSecret(k);
      void qc.invalidateQueries({ queryKey: ["m-keys"] });
    },
    onError: (e) => toast.error(msg(e)),
  });
  const revoke = useMutation({
    mutationFn: (keyId: string) => merchantApi(`/keys/${keyId}/revoke`, post()),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["m-keys"] }),
    onError: (e) => toast.error(msg(e)),
  });
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <KeyRound className="h-5 w-5" />
          </span>
          <p className="text-sm text-muted-foreground">
            Use these with HTTP Basic auth against <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">/gateway/v1</code>.
          </p>
        </div>
        <Button onClick={() => create.mutate()} disabled={create.isPending}>Generate key</Button>
      </Card>
      {secret && (
        <SecretOnce
          title="New API key created"
          rows={[{ label: "Key ID", value: secret.key_id }, { label: "Key secret", value: secret.key_secret }]}
          onClose={() => setSecret(null)}
        />
      )}
      {!q.data ? (
        <Loading error={q.error} retry={() => void q.refetch()} />
      ) : (
        <Table head={["Key ID", "Mode", "Status", "Created", ""]} empty={q.data.length === 0}>
          {q.data.map((k) => (
            <tr key={k.id}>
              <td className="px-3 py-2 font-mono text-xs">{k.key_id}</td>
              <td className="px-3 py-2">{k.mode}</td>
              <td className="px-3 py-2"><StatusBadge status={k.status} /></td>
              <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{new Date(k.created_at).toLocaleString("en-IN")}</td>
              <td className="px-3 py-2">
                {k.status === "active" && (
                  <Button size="sm" variant="outline" aria-label={`Revoke ${k.key_id}`} onClick={() => revoke.mutate(k.key_id)}>
                    Revoke
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

export function WebhooksTab() {
  const qc = useQueryClient();
  const hooks = useQuery({ queryKey: ["m-webhooks"], queryFn: () => merchantApi<Webhook[]>("/webhooks") });
  const deliveries = useQuery({
    queryKey: ["m-deliveries"],
    queryFn: () => merchantApi<Delivery[]>("/webhook-deliveries"),
    refetchInterval: 10_000,
  });
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ url: string; secret: string } | null>(null);
  const add = useMutation({
    mutationFn: () => merchantApi<{ id: string; url: string; secret: string }>("/webhooks", post({ url, events })),
    onSuccess: (w) => {
      setCreated(w);
      setUrl("");
      setEvents([]);
      void qc.invalidateQueries({ queryKey: ["m-webhooks"] });
    },
    onError: (e) => setError(msg(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => merchantApi(`/webhooks/${id}`, del),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["m-webhooks"] }),
  });
  const retry = useMutation({
    mutationFn: (id: string) => merchantApi(`/webhook-deliveries/${id}/retry`, post()),
    onSuccess: () => {
      toast.success("Delivery queued");
      void qc.invalidateQueries({ queryKey: ["m-deliveries"] });
    },
    onError: (e) => toast.error(msg(e)),
  });
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Webhook className="h-4 w-4 text-primary" aria-hidden /> Add webhook endpoint</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              if (!/^https?:\/\//.test(url)) return setError("URL must start with http:// or https://");
              add.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="webhook-url">Endpoint URL</Label>
              <Input id="webhook-url" placeholder="https://example.com/webhooks/paynova" value={url} onChange={(e) => setUrl(e.target.value)} />
            </div>
            <fieldset>
              <legend className="text-sm font-semibold">Events (none selected = all)</legend>
              <div className="mt-2 flex flex-wrap gap-3 text-sm">
                {WEBHOOK_EVENTS.map((ev) => (
                  <label key={ev} className="flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-3 py-1.5 transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:text-primary">
                    <input
                      className="accent-[var(--primary)]"
                      type="checkbox"
                      checked={events.includes(ev)}
                      onChange={(e) => setEvents((cur) => (e.target.checked ? [...cur, ev] : cur.filter((x) => x !== ev)))}
                    />
                    <span className="font-mono text-xs">{ev}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" disabled={add.isPending}>Add endpoint</Button>
          </form>
          {created && (
            <div className="mt-4">
              <SecretOnce title={`Signing secret for ${created.url}`} rows={[{ label: "Secret", value: created.secret }]} onClose={() => setCreated(null)} />
            </div>
          )}
        </CardContent>
      </Card>
      <section aria-labelledby="endpoints-h">
        <h2 id="endpoints-h" className="mb-3 text-lg font-bold tracking-tight">Endpoints</h2>
        {!hooks.data ? (
          <Loading error={hooks.error} retry={() => void hooks.refetch()} />
        ) : (
          <Table head={["URL", "Events", "Secret", ""]} empty={hooks.data.length === 0}>
            {hooks.data.map((w) => (
              <tr key={w.id}>
                <td className="break-all px-3 py-2 font-mono text-xs">{w.url}</td>
                <td className="px-3 py-2 text-xs">{w.events.length ? w.events.join(", ") : "all events"}</td>
                <td className="px-3 py-2 font-mono text-xs">{w.secret_hint}</td>
                <td className="px-3 py-2">
                  <Button size="sm" variant="outline" aria-label={`Delete ${w.url}`} onClick={() => remove.mutate(w.id)}>Delete</Button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      <section aria-labelledby="deliveries-h">
        <h2 id="deliveries-h" className="mb-3 flex items-center gap-2 text-lg font-bold tracking-tight">Delivery log <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">auto-refreshes</span></h2>
        {!deliveries.data ? (
          <Loading error={deliveries.error} retry={() => void deliveries.refetch()} />
        ) : (
          <Table head={["Event", "Endpoint", "Status", "Attempts", "Last result", "Created", ""]} empty={deliveries.data.length === 0}>
            {deliveries.data.map((d) => (
              <tr key={d.id}>
                <td className="px-3 py-2 font-mono text-xs">{d.event}<div className="text-muted-foreground">{d.event_id}</div></td>
                <td className="max-w-48 truncate px-3 py-2 font-mono text-xs" title={d.url}>{d.url}</td>
                <td className="px-3 py-2"><StatusBadge status={d.status} /></td>
                <td className="px-3 py-2">{d.attempts}</td>
                <td className="px-3 py-2 text-xs">{d.last_error ?? (d.last_status_code ? `HTTP ${d.last_status_code}` : "—")}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{new Date(d.created_at).toLocaleString("en-IN")}</td>
                <td className="px-3 py-2">
                  <Button size="sm" variant="outline" aria-label={`Retry delivery ${d.event_id}`} onClick={() => retry.mutate(d.id)}>Retry</Button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </section>
    </div>
  );
}
