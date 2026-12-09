"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, CheckCircle2, Gauge, IndianRupee, KeyRound, Play, Timer, TrendingUp, XCircle } from "lucide-react";
import { useId, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, StatCard } from "@/components/ui/card";
import { Badge, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Label, Select } from "@/components/ui/input";
import { ApiError, post, staffApi } from "@/lib/api";
import { rupees, shortDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageHeader } from "./staff-views";

export interface Metrics {
  days: number;
  total: number;
  success: number;
  value_paise: number;
  success_rate: number | null;
  p95_latency_ms: number | null;
  p50_latency_ms: number | null;
  per_day: { date: string; count: number; success: number; value_paise: number }[];
  failure_reasons: { code: string | null; reason: string | null; count: number }[];
  top_banks: { bank: string; count: number; success_rate: number; value_paise: number }[];
  by_type: Record<string, number>;
  hourly: { hour: number; count: number }[];
}

interface Ledger {
  invariants: Record<string, number>;
  healthy: boolean;
  customer_balances_paise: number;
  system_accounts: { bank: string; bank_name: string; account: string; balance_paise: number }[];
}

interface Merchant {
  id: string;
  name: string;
  mobile: string;
  category: string | null;
  keys: { key_id: string; status: string }[];
  orders: number;
}

const axis = { stroke: "var(--muted-foreground)", fontSize: 11, tickLine: false, axisLine: false } as const;
const cursorFill = { fill: "color-mix(in oklab, var(--muted) 70%, transparent)" };
const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--muted-foreground)"];

type TipRow = { name: string; value: string | number; color?: string };

/** Card-styled tooltip shared by every chart; `rows` lets a chart reshape its payload. */
function ChartTooltip({
  active,
  payload,
  label,
  title,
  rows,
}: Partial<TooltipContentProps<number, string>> & {
  title?: (label: unknown, payload: unknown) => React.ReactNode;
  rows?: (payload: Record<string, unknown>) => TipRow[];
}) {
  if (!active || !payload?.length) return null;
  const first = payload[0]?.payload as Record<string, unknown> | undefined;
  const list: TipRow[] = rows && first
    ? rows(first)
    : payload.map((p) => ({ name: String(p.name ?? p.dataKey), value: (p.value as number) ?? 0, color: (p.color ?? p.fill) as string | undefined }));
  return (
    <div className="min-w-36 rounded-xl border border-border bg-card/95 px-3 py-2 text-xs shadow-[var(--shadow-lift)] backdrop-blur">
      <p className="mb-1.5 font-semibold text-foreground">{title ? title(label, first) : String(label ?? "")}</p>
      <ul className="space-y-1">
        {list.map((r) => (
          <li key={r.name} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              {r.color && <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: r.color }} />}
              {r.name}
            </span>
            <span className="font-semibold tabular-nums text-foreground">{typeof r.value === "number" ? r.value.toLocaleString("en-IN") : r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Vertical gradient for a series colour. */
function Grad({ id, color, from = 0.95, to = 0.55 }: { id: string; color: string; from?: number; to?: number }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={color} stopOpacity={from} />
      <stop offset="100%" stopColor={color} stopOpacity={to} />
    </linearGradient>
  );
}

function LegendDots({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: i.color }} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** Kept for compatibility: a single KPI tile, now rendered as a StatCard. */
export function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <StatCard label={label} value={value} hint={hint} />;
}

function ChartCard({
  title,
  description,
  legend,
  className,
  children,
}: {
  title: string;
  description?: string;
  legend?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Card className={cn("flex flex-col", className)}>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {legend}
      </CardHeader>
      <CardContent className="h-64 min-w-0 pl-2">{children}</CardContent>
    </Card>
  );
}

export function OpsDashboard() {
  const [days, setDays] = useState(30);
  const metrics = useQuery({ queryKey: ["ops-metrics", days], queryFn: () => staffApi<Metrics>(`/api/ops/metrics?days=${days}`) });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform operations"
        icon={Activity}
        description="Switch traffic across all simulated banks (deposits excluded)."
        actions={
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ops-days">Window</Label>
              <Select id="ops-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
                <option value={60}>Last 60 days</option>
                <option value={90}>Last 90 days</option>
              </Select>
            </div>
            <SchedulerButton />
          </>
        }
      />
      {metrics.isLoading && (
        <div className="flex flex-col gap-6" aria-busy="true">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Skeleton className="h-80" />
            <Skeleton className="h-80" />
          </div>
        </div>
      )}
      {metrics.isError && <ErrorState message="Could not load metrics" onRetry={() => void metrics.refetch()} />}
      {metrics.data && <MetricsPanels m={metrics.data} />}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <LedgerPanel />
        <MerchantsPanel />
      </div>
    </div>
  );
}

export function MetricsPanels({ m }: { m: Metrics }) {
  const uid = useId().replace(/:/g, "");
  const perDay = m.per_day.map((d) => ({ date: shortDate(d.date), Success: d.success, Failed: d.count - d.success }));
  const reasons = m.failure_reasons.map((r) => ({ name: r.code ?? "?", count: r.count, reason: r.reason }));
  const banks = m.top_banks.map((b) => ({ bank: b.bank, Transactions: b.count, rate: b.success_rate }));
  const types = Object.entries(m.by_type)
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count);
  const typeTotal = types.reduce((s, t) => s + t.count, 0);
  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: `${h}`, count: m.hourly.find((x) => x.hour === h)?.count ?? 0 }));
  const peak = hourly.reduce((best, h) => (h.count > best.count ? h : best), hourly[0]!);
  const rateTone = m.success_rate == null ? "sky" : m.success_rate >= 90 ? "emerald" : m.success_rate >= 75 ? "amber" : "rose";
  return (
    <>
      <section aria-label="Key metrics" className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Transactions" value={m.total.toLocaleString("en-IN")} hint={`last ${m.days} days`} icon={<TrendingUp className="h-5 w-5" />} tone="brand" />
        <StatCard label="Value settled" value={rupees(m.value_paise)} icon={<IndianRupee className="h-5 w-5" />} tone="amber" className="order-first col-span-2 lg:order-none lg:col-span-1" />
        <StatCard
          label="Success rate"
          value={m.success_rate == null ? "—" : `${m.success_rate}%`}
          hint={`${m.success.toLocaleString("en-IN")} successful`}
          icon={<CheckCircle2 className="h-5 w-5" />}
          tone={rateTone}
        />
        <StatCard label="p95 latency" value={m.p95_latency_ms == null ? "—" : `${Math.round(m.p95_latency_ms)} ms`} icon={<Gauge className="h-5 w-5" />} tone="violet" />
        <StatCard
          label="p50 latency"
          value={m.p50_latency_ms == null ? "—" : `${Math.round(m.p50_latency_ms)} ms`}
          icon={<Timer className="h-5 w-5" />}
          tone="sky"
        />
      </section>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ChartCard
          title="Transactions per day"
          description="Successful vs failed or reversed"
          className="lg:col-span-2"
          legend={<LegendDots items={[{ label: "Success", color: "var(--series-1)" }, { label: "Failed", color: "var(--series-4)" }]} />}
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={perDay} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <Grad id={`${uid}-ok`} color="var(--series-1)" from={0.45} to={0.02} />
                <Grad id={`${uid}-bad`} color="var(--series-4)" from={0.5} to={0.02} />
              </defs>
              <CartesianGrid vertical={false} stroke="var(--grid)" strokeDasharray="3 3" />
              <XAxis dataKey="date" {...axis} minTickGap={24} />
              <YAxis {...axis} width={36} allowDecimals={false} />
              <Tooltip content={<ChartTooltip />} cursor={{ stroke: "var(--border)", strokeWidth: 1 }} />
              <Area type="monotone" dataKey="Success" stackId="a" stroke="var(--series-1)" strokeWidth={2.5} fill={`url(#${uid}-ok)`} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }} />
              <Area type="monotone" dataKey="Failed" stackId="a" stroke="var(--series-4)" strokeWidth={2} fill={`url(#${uid}-bad)`} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }} />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Failure reasons" description="Response codes of failed and reversed payments">
          {reasons.length === 0 ? (
            <p className="flex h-full items-center justify-center text-sm text-muted-foreground">No failures in this window.</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={reasons} layout="vertical" margin={{ left: 4, right: 12 }} barCategoryGap="22%">
                <defs>
                  <linearGradient id={`${uid}-fail`} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="var(--series-4)" stopOpacity={0.65} />
                    <stop offset="100%" stopColor="var(--series-4)" stopOpacity={1} />
                  </linearGradient>
                </defs>
                <CartesianGrid horizontal={false} stroke="var(--grid)" strokeDasharray="3 3" />
                <XAxis type="number" {...axis} allowDecimals={false} />
                <YAxis type="category" dataKey="name" {...axis} width={44} tick={{ fontFamily: "var(--font-mono)", fontSize: 11, fill: "var(--muted-foreground)" }} />
                <Tooltip
                  cursor={cursorFill}
                  content={
                    <ChartTooltip
                      title={(l, p) => `${String(l)} · ${(p as { reason?: string } | undefined)?.reason ?? "Unknown"}`}
                      rows={(p) => [{ name: "Payments", value: p.count as number, color: "var(--series-4)" }]}
                    />
                  }
                />
                <Bar dataKey="count" fill={`url(#${uid}-fail)`} radius={[0, 8, 8, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
        <ChartCard title="Top payer banks" description="Volume by debiting bank">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={banks} margin={{ top: 8, right: 8 }}>
              <defs>
                <Grad id={`${uid}-bank`} color="var(--series-3)" />
              </defs>
              <CartesianGrid vertical={false} stroke="var(--grid)" strokeDasharray="3 3" />
              <XAxis dataKey="bank" {...axis} tick={{ fontFamily: "var(--font-mono)", fontSize: 11, fill: "var(--muted-foreground)" }} />
              <YAxis {...axis} width={40} allowDecimals={false} />
              <Tooltip
                cursor={cursorFill}
                content={
                  <ChartTooltip
                    rows={(p) => [
                      { name: "Transactions", value: p.Transactions as number, color: "var(--series-3)" },
                      { name: "Success rate", value: `${p.rate as number}%` },
                    ]}
                  />
                }
              />
              <Bar dataKey="Transactions" fill={`url(#${uid}-bank)`} radius={[8, 8, 2, 2]} maxBarSize={56} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="By transaction type" description={`${typeTotal.toLocaleString("en-IN")} transactions`}>
          <div className="flex h-full items-center gap-4">
            <div className="relative aspect-square h-full max-h-56 max-w-[50%] shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Tooltip content={<ChartTooltip title={(_l, p) => String((p as { type?: string } | undefined)?.type ?? "")} rows={(p) => [{ name: "Transactions", value: p.count as number }]} />} />
                  <Pie data={types} dataKey="count" nameKey="type" innerRadius="62%" outerRadius="92%" paddingAngle={2} cornerRadius={6} stroke="var(--card)" strokeWidth={2}>
                    {types.map((t, i) => (
                      <Cell key={t.type} fill={SERIES[i % SERIES.length]} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            </div>
            <ul className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
              {types.map((t, i) => (
                <li key={t.type} className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: SERIES[i % SERIES.length] }} />
                    <span className="truncate font-mono text-xs">{t.type}</span>
                  </span>
                  <span className="text-xs font-semibold tabular-nums text-muted-foreground">
                    {typeTotal ? Math.round((t.count / typeTotal) * 100) : 0}%
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </ChartCard>
        <ChartCard title="Hour of day (IST)" description={peak.count ? `When people pay · peak at ${peak.hour}:00` : "When people pay"}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={hourly} margin={{ top: 8, right: 8 }}>
              <defs>
                <Grad id={`${uid}-hour`} color="var(--series-1)" />
                <Grad id={`${uid}-peak`} color="var(--series-2)" from={1} to={0.7} />
              </defs>
              <CartesianGrid vertical={false} stroke="var(--grid)" strokeDasharray="3 3" />
              <XAxis dataKey="hour" {...axis} interval={2} />
              <YAxis {...axis} width={32} allowDecimals={false} />
              <Tooltip cursor={cursorFill} content={<ChartTooltip title={(h) => `${String(h)}:00 – ${String(h)}:59`} rows={(p) => [{ name: "Transactions", value: p.count as number, color: "var(--series-1)" }]} />} />
              <Bar dataKey="count" name="Transactions" radius={[6, 6, 2, 2]}>
                {hourly.map((h) => (
                  <Cell key={h.hour} fill={h.hour === peak.hour && peak.count ? `url(#${uid}-peak)` : `url(#${uid}-hour)`} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>
    </>
  );
}

function SchedulerButton() {
  const qc = useQueryClient();
  const run = useMutation({
    mutationFn: () => staffApi<Record<string, number>>("/api/ops/scheduler/run", post()),
    onSuccess: (r) => {
      toast.success("Scheduler ran", {
        description: Object.entries(r)
          .map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`)
          .join(" · "),
      });
      void qc.invalidateQueries({ queryKey: ["ops-metrics"] });
    },
    onError: () => toast.error("Scheduler run failed"),
  });
  return (
    <Button variant="outline" onClick={() => run.mutate()} disabled={run.isPending}>
      <Play className="h-4 w-4" /> Run scheduler now
    </Button>
  );
}

function LedgerPanel() {
  const ledger = useQuery({ queryKey: ["ops-ledger"], queryFn: () => staffApi<Ledger>("/api/ops/ledger") });
  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Ledger health</CardTitle>
          {ledger.data &&
            (ledger.data.healthy ? (
              <Badge tone="success" className="gap-1 px-2.5 py-1 text-xs">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Balanced
              </Badge>
            ) : (
              <Badge tone="danger" className="gap-1 px-2.5 py-1 text-xs">
                <XCircle className="h-3.5 w-3.5" aria-hidden /> Attention
              </Badge>
            ))}
        </div>
        <CardDescription>Double-entry invariants and system (settlement / clearing) positions.</CardDescription>
      </CardHeader>
      <CardContent>
        {ledger.isLoading && <Skeleton className="h-40" />}
        {ledger.isError && <ErrorState message="Could not load ledger health" />}
        {ledger.data && (
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-2 gap-2 text-sm">
              {Object.entries(ledger.data.invariants).map(([k, v]) => (
                <div key={k} className={cn("rounded-xl border p-3", v === 0 ? "border-success/25 bg-success/5" : "border-destructive/30 bg-destructive/5")}>
                  <dt className="text-xs capitalize text-muted-foreground">{k.replace(/_/g, " ")}</dt>
                  <dd className={cn("mt-0.5 font-mono text-lg font-bold", v === 0 ? "text-success" : "text-destructive")} data-testid={`inv-${k}`}>
                    {v}
                  </dd>
                </div>
              ))}
              <div className="col-span-2 rounded-xl border border-border bg-muted/50 p-3">
                <dt className="text-xs text-muted-foreground">customer + wallet balances</dt>
                <dd className="mt-0.5 text-lg font-bold tabular-nums">{rupees(ledger.data.customer_balances_paise)}</dd>
              </div>
            </dl>
            <div className="-mx-5 overflow-x-auto border-t border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/70 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-5 py-2 font-semibold">Bank</th>
                    <th scope="col" className="px-5 py-2 font-semibold">System account</th>
                    <th scope="col" className="px-5 py-2 text-right font-semibold">Position</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {ledger.data.system_accounts.map((a) => (
                    <tr key={`${a.bank}-${a.account}`} className="hover:bg-muted/50">
                      <td className="px-5 py-2">
                        <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold">{a.bank}</span>
                      </td>
                      <td className="px-5 py-2 font-mono text-xs">{a.account}</td>
                      <td className={cn("whitespace-nowrap px-5 py-2 text-right font-semibold tabular-nums", a.balance_paise < 0 ? "text-destructive" : "text-success")}>
                        {rupees(a.balance_paise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function MerchantsPanel() {
  const qc = useQueryClient();
  const [secret, setSecret] = useState<{ key_id: string; key_secret: string; name: string } | null>(null);
  const merchants = useQuery({ queryKey: ["ops-merchants"], queryFn: () => staffApi<Merchant[]>("/api/ops/merchants") });
  const issue = useMutation({
    mutationFn: (m: Merchant) =>
      staffApi<{ key_id: string; key_secret: string }>(`/api/ops/merchants/${m.id}/keys`, post()).then((r) => ({ ...r, name: m.name })),
    onSuccess: (r) => {
      setSecret(r);
      void qc.invalidateQueries({ queryKey: ["ops-merchants"] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not issue key"),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Gateway merchants</CardTitle>
        <CardDescription>PayNova Checkout sandbox merchants and their API keys.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {secret && (
          <div role="status" className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
            <p className="font-semibold">New key for {secret.name} — copy the secret now, it is not shown again.</p>
            <p className="mt-2 break-all rounded-lg bg-card px-2 py-1 font-mono text-xs">key_id: {secret.key_id}</p>
            <p className="mt-1 break-all rounded-lg bg-card px-2 py-1 font-mono text-xs">key_secret: {secret.key_secret}</p>
            <Button size="sm" variant="ghost" className="mt-1" onClick={() => setSecret(null)}>
              Done
            </Button>
          </div>
        )}
        {merchants.isLoading && <Skeleton className="h-32" />}
        {merchants.isError && <ErrorState message="Could not load merchants" />}
        <ul className="flex flex-col gap-2">
          {merchants.data?.map((m) => {
            const active = m.keys.filter((k) => k.status === "active").length;
            return (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3 text-sm transition-colors hover:border-primary/40">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={m.name} size="md" />
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {m.name} {m.category && <span className="ml-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{m.category}</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {m.orders} orders · {active} active keys
                      {m.keys[0] && <span className="break-all font-mono"> · {m.keys[0].key_id}</span>}
                    </p>
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => issue.mutate(m)} disabled={issue.isPending}>
                  <KeyRound className="h-4 w-4" aria-hidden /> Issue API key
                </Button>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
