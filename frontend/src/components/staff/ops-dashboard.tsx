"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, KeyRound, Play, XCircle } from "lucide-react";
import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Label, Select } from "@/components/ui/input";
import { ApiError, post, staffApi } from "@/lib/api";
import { rupees, shortDate } from "@/lib/format";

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

const axis = { stroke: "var(--muted-foreground)", fontSize: 12, tickLine: false, axisLine: false } as const;
const tooltipStyle = {
  contentStyle: { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 },
  labelStyle: { color: "var(--foreground)" },
  cursor: { fill: "var(--muted)" },
};

export function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <CardContent className="pt-5">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

function ChartCard({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="h-64">{children}</CardContent>
    </Card>
  );
}

export function OpsDashboard() {
  const [days, setDays] = useState(30);
  const metrics = useQuery({ queryKey: ["ops-metrics", days], queryFn: () => staffApi<Metrics>(`/api/ops/metrics?days=${days}`) });
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Platform operations</h1>
          <p className="text-sm text-muted-foreground">Switch traffic across all simulated banks (deposits excluded).</p>
        </div>
        <div className="flex items-end gap-2">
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
        </div>
      </div>
      {metrics.isLoading && <Skeleton className="h-96" />}
      {metrics.isError && <ErrorState message="Could not load metrics" onRetry={() => void metrics.refetch()} />}
      {metrics.data && <MetricsPanels m={metrics.data} />}
      <div className="grid gap-6 lg:grid-cols-2">
        <LedgerPanel />
        <MerchantsPanel />
      </div>
    </div>
  );
}

export function MetricsPanels({ m }: { m: Metrics }) {
  const perDay = m.per_day.map((d) => ({ date: shortDate(d.date), Success: d.success, Failed: d.count - d.success }));
  const reasons = m.failure_reasons.map((r) => ({ name: r.code ?? "?", count: r.count, reason: r.reason }));
  const banks = m.top_banks.map((b) => ({ bank: b.bank, Transactions: b.count, rate: b.success_rate }));
  const types = Object.entries(m.by_type)
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count);
  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: `${h}`, count: m.hourly.find((x) => x.hour === h)?.count ?? 0 }));
  return (
    <>
      <section aria-label="Key metrics" className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Kpi label="Transactions" value={m.total.toLocaleString("en-IN")} hint={`last ${m.days} days`} />
        <Kpi label="Value settled" value={rupees(m.value_paise)} />
        <Kpi label="Success rate" value={m.success_rate == null ? "—" : `${m.success_rate}%`} hint={`${m.success.toLocaleString("en-IN")} successful`} />
        <Kpi label="p95 latency" value={m.p95_latency_ms == null ? "—" : `${Math.round(m.p95_latency_ms)} ms`} />
        <Kpi label="p50 latency" value={m.p50_latency_ms == null ? "—" : `${Math.round(m.p50_latency_ms)} ms`} />
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard title="Transactions per day" description="Successful vs failed or reversed">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={perDay}>
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="date" {...axis} minTickGap={16} />
              <YAxis {...axis} width={32} allowDecimals={false} />
              <Tooltip {...tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Success" stackId="a" fill="var(--series-1)" />
              <Bar dataKey="Failed" stackId="a" fill="var(--series-4)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Failure reasons" description="Response codes of failed and reversed payments">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={reasons} layout="vertical" margin={{ left: 8 }}>
              <CartesianGrid horizontal={false} stroke="var(--grid)" />
              <XAxis type="number" {...axis} allowDecimals={false} />
              <YAxis type="category" dataKey="name" {...axis} width={40} />
              <Tooltip {...tooltipStyle} formatter={(v, _n, p) => [v, (p?.payload as { reason?: string })?.reason ?? "count"]} />
              <Bar dataKey="count" fill="var(--series-4)" radius={[0, 3, 3, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Top payer banks" description="Volume by debiting bank">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={banks}>
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="bank" {...axis} />
              <YAxis {...axis} width={36} allowDecimals={false} />
              <Tooltip {...tooltipStyle} formatter={(v, _n, p) => [`${v} (${(p?.payload as { rate: number }).rate}% success)`, "Transactions"]} />
              <Bar dataKey="Transactions" fill="var(--series-3)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="By transaction type">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={types}>
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="type" {...axis} />
              <YAxis {...axis} width={36} allowDecimals={false} />
              <Tooltip {...tooltipStyle} />
              <Bar dataKey="count" name="Transactions" fill="var(--series-2)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Hour of day (IST)" description="When people pay">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={hourly}>
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="hour" {...axis} interval={2} />
              <YAxis {...axis} width={32} allowDecimals={false} />
              <Tooltip {...tooltipStyle} labelFormatter={(h) => `${h}:00`} />
              <Bar dataKey="count" name="Transactions" fill="var(--series-1)" radius={[3, 3, 0, 0]} />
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
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>Ledger health</CardTitle>
          {ledger.data &&
            (ledger.data.healthy ? (
              <Badge tone="success">
                <CheckCircle2 className="mr-1 h-3.5 w-3.5" aria-hidden /> Balanced
              </Badge>
            ) : (
              <Badge tone="danger">
                <XCircle className="mr-1 h-3.5 w-3.5" aria-hidden /> Attention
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
                <div key={k} className="rounded-md bg-muted p-2">
                  <dt className="text-xs text-muted-foreground">{k.replace(/_/g, " ")}</dt>
                  <dd className="font-mono font-semibold" data-testid={`inv-${k}`}>
                    {v}
                  </dd>
                </div>
              ))}
              <div className="col-span-2 rounded-md bg-muted p-2">
                <dt className="text-xs text-muted-foreground">customer + wallet balances</dt>
                <dd className="font-semibold">{rupees(ledger.data.customer_balances_paise)}</dd>
              </div>
            </dl>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-1.5 font-medium">Bank</th>
                  <th className="py-1.5 font-medium">System account</th>
                  <th className="py-1.5 text-right font-medium">Position</th>
                </tr>
              </thead>
              <tbody>
                {ledger.data.system_accounts.map((a) => (
                  <tr key={`${a.bank}-${a.account}`} className="border-b border-border/60">
                    <td className="py-1.5">{a.bank}</td>
                    <td className="py-1.5 font-mono text-xs">{a.account}</td>
                    <td className={`py-1.5 text-right tabular-nums ${a.balance_paise < 0 ? "text-destructive" : ""}`}>{rupees(a.balance_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
          <div role="status" className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
            <p className="font-medium">New key for {secret.name} — copy the secret now, it is not shown again.</p>
            <p className="mt-1 font-mono text-xs">key_id: {secret.key_id}</p>
            <p className="font-mono text-xs break-all">key_secret: {secret.key_secret}</p>
            <Button size="sm" variant="ghost" className="mt-1" onClick={() => setSecret(null)}>
              Done
            </Button>
          </div>
        )}
        {merchants.isLoading && <Skeleton className="h-32" />}
        {merchants.isError && <ErrorState message="Could not load merchants" />}
        <ul className="divide-y divide-border">
          {merchants.data?.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div>
                <p className="font-medium">
                  {m.name} <span className="text-xs text-muted-foreground">{m.category}</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {m.orders} orders · {m.keys.filter((k) => k.status === "active").length} active keys
                  {m.keys[0] && <span className="font-mono"> · {m.keys[0].key_id}</span>}
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={() => issue.mutate(m)} disabled={issue.isPending}>
                <KeyRound className="h-4 w-4" /> Issue API key
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
