"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  BadgeCheck,
  Banknote,
  CreditCard,
  FileClock,
  KeyRound,
  Lock,
  Scale,
  Search,
  ShieldAlert,
  Snowflake,
  Undo2,
  UserPlus,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { FadeIn } from "@/components/motion/transitions";
import { StatusBadge } from "@/components/status-badge";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, StatCard } from "@/components/ui/card";
import { Badge, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { ApiError, post, staffApi } from "@/lib/api";
import { MOBILE_RE, dateTime, rupees, toPaise } from "@/lib/format";
import type { Txn } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useStaff } from "./staff-shell";
import type { AuditRow, StaffCustomerDetail, StaffCustomerRow, StaffDispute } from "./staff-types";

function msg(err: unknown): string {
  return err instanceof ApiError ? err.message : "Request failed";
}

/* ---------- shared console building blocks ---------- */

export function PageHeader({
  title,
  description,
  icon: Icon,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  icon?: LucideIcon;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3">
        {Icon && (
          <span aria-hidden className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-brand-3 text-primary-foreground shadow-[var(--shadow-glow)] sm:flex">
            <Icon className="h-5 w-5" />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">{actions}</div>}
    </div>
  );
}

/** Table frame: own horizontal scroll, sticky header, zebra-free hover rows. */
export function ConsoleTable({ head, children, align = {}, maxHeight }: { head: string[]; children: React.ReactNode; align?: Record<number, "right">; maxHeight?: string }) {
  return (
    <div className={cn("overflow-x-auto", maxHeight && "overflow-y-auto")} style={maxHeight ? { maxHeight } : undefined}>
      <table className="w-full text-sm">
        <thead className="sticky top-0 z-10 bg-muted/90 text-left text-[11px] uppercase tracking-wider text-muted-foreground backdrop-blur">
          <tr>
            {head.map((h, i) => (
              <th key={`${h}-${i}`} scope="col" className={cn("whitespace-nowrap px-4 py-2.5 font-semibold", align[i] === "right" && "text-right")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70 [&>tr]:transition-colors [&>tr:hover]:bg-muted/50">{children}</tbody>
      </table>
    </div>
  );
}

const td = "px-4 py-3";

function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <Card className="space-y-3 p-5" aria-busy="true">
      <Skeleton className="h-8 w-full" />
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </Card>
  );
}

/* ---------- customers ---------- */

export function CustomersView() {
  const staff = useStaff();
  const [q, setQ] = useState("");
  const [bank, setBank] = useState("");
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (bank) params.set("bank_code", bank);
  const list = useQuery({
    queryKey: ["staff-customers", q, bank],
    queryFn: () => staffApi<StaffCustomerRow[]>(`/api/staff/customers?${params.toString()}`),
  });
  const rows = list.data ?? [];
  const total = rows.reduce((s, c) => s + c.total_balance_paise, 0);
  const frozen = rows.filter((c) => c.frozen).length;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Customers"
        icon={Users}
        description={staff.bank_name ? `Customers of ${staff.bank_name}` : "Customers across all simulated banks"}
        actions={
          <>
            <div className="flex w-full flex-col gap-1.5 sm:w-72">
              <Label htmlFor="cust-search">Search customers</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden />
                <Input id="cust-search" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, customer ID, mobile" />
              </div>
            </div>
            {staff.role === "platform_admin" && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cust-bank">Bank</Label>
                <Select id="cust-bank" value={bank} onChange={(e) => setBank(e.target.value)}>
                  <option value="">All banks</option>
                  <option value="AURB">Aurora</option>
                  <option value="MERB">Meridian</option>
                  <option value="KAVB">Kaveri</option>
                </Select>
              </div>
            )}
          </>
        }
      />
      {list.data && (
        <section aria-label="Customer summary" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Customers shown" value={rows.length.toLocaleString("en-IN")} icon={<Users className="h-5 w-5" />} tone="brand" />
          <StatCard label="Combined balance" value={rupees(total)} icon={<Wallet className="h-5 w-5" />} tone="emerald" />
          <StatCard label="Frozen" value={frozen} hint={frozen ? "need review" : "none frozen"} icon={<Snowflake className="h-5 w-5" />} tone={frozen ? "rose" : "sky"} />
        </section>
      )}
      {list.isLoading && <TableSkeleton />}
      {list.isError && <ErrorState message={msg(list.error)} onRetry={() => void list.refetch()} />}
      {list.data && list.data.length === 0 && <EmptyState title="No customers match" description="Try a different name, customer ID or mobile number." />}
      {list.data && list.data.length > 0 && (
        <Card className="overflow-hidden">
          <ConsoleTable head={["Customer", "ID", "Bank", "Mobile", "Accounts", "Balance", "Status"]} align={{ 4: "right", 5: "right" }} maxHeight="70vh">
            {list.data.map((c) => (
              <tr key={c.id}>
                <td className={td}>
                  <Link href={`/staff/customers/${c.id}`} className="group flex items-center gap-3 font-semibold hover:text-primary">
                    <Avatar name={c.full_name} size="sm" />
                    <span className="whitespace-nowrap group-hover:underline">{c.full_name}</span>
                  </Link>
                </td>
                <td className={cn(td, "font-mono text-xs")}>{c.customer_id}</td>
                <td className={td}>
                  <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold">{c.bank_code}</span>
                </td>
                <td className={cn(td, "tabular-nums")}>{c.mobile}</td>
                <td className={cn(td, "text-right tabular-nums")}>{c.accounts}</td>
                <td className={cn(td, "whitespace-nowrap text-right font-semibold tabular-nums")}>{rupees(c.total_balance_paise)}</td>
                <td className={td}>{c.frozen ? <Badge tone="danger">frozen</Badge> : <Badge tone="success">active</Badge>}</td>
              </tr>
            ))}
          </ConsoleTable>
        </Card>
      )}
    </div>
  );
}

export function CustomerDetailView({ id }: { id: string }) {
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ["staff-customer", id],
    queryFn: () => staffApi<StaffCustomerDetail>(`/api/staff/customers/${id}`),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["staff-customer", id] });
    void qc.invalidateQueries({ queryKey: ["staff-customers"] });
  };
  const action = useMutation({
    mutationFn: ({ acct, act }: { acct: string; act: "freeze" | "unfreeze" }) => staffApi(`/api/staff/accounts/${acct}/${act}`, post()),
    onSuccess: (_, v) => {
      toast.success(v.act === "freeze" ? "Account frozen" : "Account unfrozen");
      refresh();
    },
    onError: (e) => toast.error(msg(e)),
  });
  if (detail.isLoading)
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-28" />
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  if (detail.isError || !detail.data) return <ErrorState message={msg(detail.error)} />;
  const { customer, accounts, recent } = detail.data;
  return (
    <div className="flex flex-col gap-6">
      <Link href="/staff" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-primary hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden /> All customers
      </Link>
      <FadeIn>
        <div className="bg-hero relative overflow-hidden rounded-2xl p-6 text-white shadow-[var(--shadow-lift)]">
          <div aria-hidden className="bg-dots absolute inset-0 opacity-20" />
          <div className="relative flex flex-wrap items-center gap-4">
            <Avatar name={customer.full_name} size="xl" className="ring-white/30" />
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight">{customer.full_name}</h1>
              <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-white/80">
                <span className="font-mono">{customer.customer_id}</span>
                <span>{customer.bank_code}</span>
                <span className="tabular-nums">{customer.mobile}</span>
                <span className="inline-flex items-center gap-1">
                  <BadgeCheck className="h-4 w-4" aria-hidden /> KYC {customer.kyc_status}
                </span>
              </p>
            </div>
          </div>
        </div>
      </FadeIn>
      <div className="grid gap-4 md:grid-cols-2">
        {accounts.map((a) => (
          <Card key={a.id} className={cn(a.status === "frozen" && "ring-1 ring-destructive/40")}>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 capitalize">
                  <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    {a.status === "frozen" ? <Lock className="h-4 w-4" /> : <CreditCard className="h-4 w-4" />}
                  </span>
                  {a.label}
                </CardTitle>
                <StatusBadge status={a.status} />
              </div>
              <CardDescription className="font-mono">
                {a.account_number} · {a.ifsc}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Available balance</p>
                <p className="text-3xl font-bold tracking-tight tabular-nums">{rupees(a.balance_paise)}</p>
              </div>
              <div className="flex gap-2">
                {a.status === "frozen" ? (
                  <Button size="sm" onClick={() => action.mutate({ acct: a.id, act: "unfreeze" })}>
                    Unfreeze account
                  </Button>
                ) : (
                  <Button size="sm" variant="destructive" onClick={() => action.mutate({ acct: a.id, act: "freeze" })}>
                    <Snowflake className="h-4 w-4" aria-hidden /> Freeze account
                  </Button>
                )}
              </div>
              <DepositForm accountId={a.id} onDone={refresh} />
            </CardContent>
          </Card>
        ))}
      </div>
      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle>Recent transactions</CardTitle>
        </CardHeader>
        <TxnTable txns={recent} />
      </Card>
    </div>
  );
}

function DepositForm({ accountId, onDone }: { accountId: string; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("Cash deposit");
  const paise = toPaise(amount);
  const dep = useMutation({
    mutationFn: () => staffApi<Txn>(`/api/staff/accounts/${accountId}/deposit`, post({ amount, note })),
    onSuccess: (t) => {
      toast.success(`Deposited ${rupees(t.amount_paise)} (UTR ${t.utr})`);
      setAmount("");
      onDone();
    },
    onError: (e) => toast.error(msg(e)),
  });
  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-muted/40 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (paise) dep.mutate();
      }}
    >
      <p className="flex w-full items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Banknote className="h-3.5 w-3.5" aria-hidden /> Cash deposit
      </p>
      <div className="flex w-full flex-col gap-1.5 sm:w-36">
        <Label htmlFor={`dep-amt-${accountId}`}>Deposit amount (₹)</Label>
        <Input id={`dep-amt-${accountId}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Label htmlFor={`dep-note-${accountId}`}>Deposit note</Label>
        <Input id={`dep-note-${accountId}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} />
      </div>
      <Button type="submit" disabled={!paise || dep.isPending} className="h-11">
        Credit deposit
      </Button>
    </form>
  );
}

/* ---------- transactions ---------- */

export function TxnTable({ txns }: { txns: Txn[] }) {
  if (!txns.length)
    return (
      <div className="p-5">
        <EmptyState title="No transactions" />
      </div>
    );
  return (
    <ConsoleTable head={["Time", "UTR", "Type", "Payer", "Payee", "Amount", "Status", "Reason"]} align={{ 5: "right" }} maxHeight="70vh">
      {txns.map((t) => (
        <tr key={t.id} className="align-top">
          <td className={cn(td, "whitespace-nowrap text-xs text-muted-foreground")}>{dateTime(t.created_at)}</td>
          <td className={cn(td, "font-mono text-xs")}>{t.utr}</td>
          <td className={td}>
            <span className="font-semibold">{t.type}</span> <span className="text-xs text-muted-foreground">{t.channel}</span>
          </td>
          <td className={cn(td, "min-w-36")}>
            {t.payer_name}
            <span className="block text-xs text-muted-foreground">{t.payer_vpa ?? t.payer_bank}</span>
          </td>
          <td className={cn(td, "min-w-36")}>
            {t.payee_name}
            <span className="block text-xs text-muted-foreground">{t.payee_vpa ?? t.payee_bank}</span>
          </td>
          <td className={cn(td, "whitespace-nowrap text-right font-semibold tabular-nums")}>{rupees(t.amount_paise)}</td>
          <td className={td}>
            <StatusBadge status={t.status} />
          </td>
          <td className={cn(td, "min-w-44 text-xs", t.failure_code ? "text-destructive" : "text-muted-foreground")}>
            {t.failure_code ? `${t.failure_code}: ${t.failure_reason}` : ""}
          </td>
        </tr>
      ))}
    </ConsoleTable>
  );
}

export function TransactionsView() {
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const params = new URLSearchParams({ limit: "100" });
  if (status) params.set("status", status);
  if (type) params.set("type", type);
  if (q) params.set("q", q.trim());
  const list = useQuery({
    queryKey: ["staff-txns", status, type, q],
    queryFn: () => staffApi<Txn[]>(`/api/staff/transactions?${params.toString()}`),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Switch transactions" icon={ArrowLeftRight} description="The latest 100 transactions touching your bank, newest first." />
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <div className="flex min-w-32 flex-1 flex-col gap-1.5 sm:flex-none">
          <Label htmlFor="tx-status">Status</Label>
          <Select id="tx-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {["SUCCESS", "FAILED", "REVERSED", "DEBITED", "INITIATED"].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex min-w-32 flex-1 flex-col gap-1.5 sm:flex-none">
          <Label htmlFor="tx-type">Type</Label>
          <Select id="tx-type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All</option>
            {["PAY", "COLLECT", "MANDATE", "NEFT", "IMPS", "DEPOSIT", "TOPUP", "GATEWAY", "REFUND"].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex w-full flex-col gap-1.5 sm:w-64">
          <Label htmlFor="tx-q">UTR or UPI ID</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden />
            <Input id="tx-q" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="123456789012" />
          </div>
        </div>
        <Button variant="outline" className="h-11" onClick={() => setStatus("REVERSED")}>
          <Undo2 className="h-4 w-4" aria-hidden /> Show reversals
        </Button>
      </Card>
      {list.isLoading && <TableSkeleton />}
      {list.isError && <ErrorState message={msg(list.error)} />}
      {list.data && (
        <Card className="overflow-hidden">
          <TxnTable txns={list.data} />
        </Card>
      )}
    </div>
  );
}

/* ---------- disputes ---------- */

export function DisputesView() {
  const qc = useQueryClient();
  const [status, setStatus] = useState("OPEN");
  const list = useQuery({
    queryKey: ["staff-disputes", status],
    queryFn: () => staffApi<StaffDispute[]>(`/api/staff/disputes${status ? `?status=${status}` : ""}`),
  });
  const resolve = useMutation({
    mutationFn: ({ id, action, note }: { id: string; action: "refund" | "reject"; note: string }) =>
      staffApi(`/api/staff/disputes/${id}/resolve`, post({ action, note })),
    onSuccess: (_, v) => {
      toast.success(v.action === "refund" ? "Refunded to the payer" : "Dispute rejected");
      void qc.invalidateQueries({ queryKey: ["staff-disputes"] });
    },
    onError: (e) => toast.error(msg(e)),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Dispute queue"
        icon={Scale}
        description="Refund by chargeback from the payee, falling back to the bank's own funds."
        actions={
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="dsp-status">Show</Label>
            <Select id="dsp-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="OPEN">Open</option>
              <option value="RESOLVED_REFUND">Refunded</option>
              <option value="REJECTED">Rejected</option>
              <option value="">All</option>
            </Select>
          </div>
        }
      />
      {list.isLoading && (
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      )}
      {list.isError && <ErrorState message={msg(list.error)} />}
      {list.data?.length === 0 && <EmptyState title="No disputes here" description="Nothing is waiting in this queue." />}
      <div className="grid gap-4 md:grid-cols-2">
        {list.data?.map((d) => (
          <DisputeCard key={d.id} d={d} onResolve={(action, note) => resolve.mutate({ id: d.id, action, note })} busy={resolve.isPending} />
        ))}
      </div>
    </div>
  );
}

function DisputeCard({ d, onResolve, busy }: { d: StaffDispute; onResolve: (a: "refund" | "reject", note: string) => void; busy: boolean }) {
  const [note, setNote] = useState("");
  const open = d.status === "OPEN";
  return (
    <Card className={cn("relative overflow-hidden", open && "before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-gradient-to-b before:from-warning before:to-brand-2")}>
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <span aria-hidden className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", open ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground")}>
              <ShieldAlert className="h-5 w-5" />
            </span>
            <div>
              <CardTitle className="text-lg tabular-nums">{rupees(d.txn.amount_paise)}</CardTitle>
              <p className="text-sm capitalize text-muted-foreground">{d.reason.replace(/_/g, " ").toLowerCase()}</p>
            </div>
          </div>
          <StatusBadge status={d.status} />
        </div>
        <CardDescription className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium text-foreground">{d.txn.payer_name}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-label="to" />
          <span className="font-medium text-foreground">{d.txn.payee_name}</span>
          <span>· UTR <span className="font-mono">{d.txn.utr}</span></span>
          <span>· raised {dateTime(d.created_at)}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {d.description && <blockquote className="rounded-xl border-l-2 border-border bg-muted/50 px-3 py-2 text-sm italic">“{d.description}”</blockquote>}
        {open ? (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`note-${d.id}`}>Resolution note</Label>
              <Textarea id={`note-${d.id}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => onResolve("refund", note)} disabled={busy}>
                Refund payer
              </Button>
              <Button size="sm" variant="outline" onClick={() => onResolve("reject", note)} disabled={busy}>
                Reject
              </Button>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{d.resolution_note || "Resolved"}</p>
        )}
      </CardContent>
    </Card>
  );
}

/* ---------- audit ---------- */

export function AuditView() {
  const list = useQuery({ queryKey: ["staff-audit"], queryFn: () => staffApi<AuditRow[]>("/api/staff/audit?limit=200") });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Audit log" icon={FileClock} description="The last 200 staff and system actions, newest first." />
      {list.isLoading && <TableSkeleton />}
      {list.isError && <ErrorState message={msg(list.error)} />}
      {list.data?.length === 0 && <EmptyState title="No audit entries" />}
      {list.data && list.data.length > 0 && (
        <Card className="overflow-hidden">
          <ConsoleTable head={["Time", "Actor", "Action", "Target", "Details", "IP"]} maxHeight="75vh">
            {list.data.map((a) => (
              <tr key={a.id} className="align-top">
                <td className={cn(td, "whitespace-nowrap text-xs text-muted-foreground")}>{dateTime(a.created_at)}</td>
                <td className={td}>
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-semibold">{a.actor_kind}</span>
                </td>
                <td className={cn(td, "whitespace-nowrap font-mono text-xs text-primary")}>{a.action}</td>
                <td className={cn(td, "font-mono text-xs")}>{a.target ?? ""}</td>
                <td className={cn(td, "min-w-56 max-w-md break-all font-mono text-[11px] text-muted-foreground")}>
                  {Object.keys(a.meta).length ? JSON.stringify(a.meta) : ""}
                </td>
                <td className={cn(td, "whitespace-nowrap font-mono text-xs")}>{a.ip ?? ""}</td>
              </tr>
            ))}
          </ConsoleTable>
        </Card>
      )}
    </div>
  );
}

/* ---------- open account ---------- */

interface OpenResult {
  customer: { customer_id: string; full_name: string; bank_code: string };
  temporary_password: string;
  account: { account_number: string; ifsc: string; balance_paise: number };
  debit_card: { last6: string; expiry: string };
}

export function OpenAccountView() {
  const staff = useStaff();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [type, setType] = useState("savings");
  const [deposit, setDeposit] = useState("");
  const [bank, setBank] = useState("AURB");
  const [result, setResult] = useState<OpenResult | null>(null);
  const mobileOk = MOBILE_RE.test(mobile);
  const depositOk = deposit === "" || toPaise(deposit) !== null;
  const open = useMutation({
    mutationFn: () =>
      staffApi<OpenResult>(
        "/api/staff/customers",
        post({
          full_name: name,
          mobile,
          email: email || null,
          account_type: type,
          initial_deposit: deposit || null,
          bank_code: staff.role === "platform_admin" ? bank : null,
        }),
      ),
    onSuccess: (r) => {
      setResult(r);
      setName("");
      setMobile("");
      setEmail("");
      setDeposit("");
      void qc.invalidateQueries({ queryKey: ["staff-customers"] });
    },
    onError: (e) => toast.error(msg(e)),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Open account" icon={UserPlus} description="Onboard a customer at the branch counter." />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Open a new customer account</CardTitle>
            <CardDescription>Creates the customer, a savings/current account and a debit card.</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (mobileOk && depositOk) open.mutate();
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="new-name">Full name</Label>
                <Input id="new-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-mobile">Mobile number</Label>
                  <Input id="new-mobile" inputMode="numeric" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ""))} aria-invalid={mobile !== "" && !mobileOk} required />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-email">Email (optional)</Label>
                  <Input id="new-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-type">Account type</Label>
                  <Select id="new-type" value={type} onChange={(e) => setType(e.target.value)}>
                    <option value="savings">Savings</option>
                    <option value="current">Current</option>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-deposit">Initial deposit (₹)</Label>
                  <Input id="new-deposit" inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} aria-invalid={!depositOk} />
                </div>
              </div>
              {staff.role === "platform_admin" && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-bank">Bank</Label>
                  <Select id="new-bank" value={bank} onChange={(e) => setBank(e.target.value)}>
                    <option value="AURB">Aurora Bank</option>
                    <option value="MERB">Meridian Bank</option>
                    <option value="KAVB">Kaveri Co-operative Bank</option>
                  </Select>
                </div>
              )}
              <Button type="submit" size="lg" disabled={!mobileOk || !depositOk || open.isPending}>
                {open.isPending ? "Opening…" : "Open account"}
              </Button>
            </form>
          </CardContent>
        </Card>
        {result ? (
          <FadeIn>
            <Card role="status" data-testid="open-result" className="overflow-hidden">
              <div className="bg-hero flex items-center gap-3 p-5 text-white">
                <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15">
                  <KeyRound className="h-5 w-5" />
                </span>
                <div>
                  <CardTitle>Account opened — share these details once</CardTitle>
                  <p className="text-sm text-white/80">The temporary password is not shown again.</p>
                </div>
              </div>
              <CardContent className="pt-5">
                <dl className="divide-y divide-border text-sm">
                  {(
                    [
                      ["Customer", `${result.customer.full_name} (${result.customer.bank_code})`],
                      ["Customer ID", result.customer.customer_id],
                      ["Temporary password", result.temporary_password],
                      ["Account number", result.account.account_number],
                      ["IFSC", result.account.ifsc],
                      ["Opening balance", rupees(result.account.balance_paise)],
                      ["Debit card (last 6)", result.debit_card.last6],
                      ["Card expiry", result.debit_card.expiry],
                    ] as const
                  ).map(([k, v]) => (
                    <div key={k} className="grid grid-cols-2 gap-2 py-2">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd
                        className={cn("break-all font-mono font-medium", k === "Temporary password" && "w-fit rounded-md bg-accent px-1.5 text-accent-foreground")}
                        data-testid={`open-${k.toLowerCase().replace(/[^a-z]+/g, "-")}`}
                      >
                        {v}
                      </dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          </FadeIn>
        ) : (
          <Card className="hidden flex-col items-center justify-center gap-3 border-dashed p-10 text-center lg:flex">
            <span aria-hidden className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <CreditCard className="h-7 w-7" />
            </span>
            <p className="font-semibold">Credentials appear here</p>
            <p className="max-w-xs text-sm text-muted-foreground">
              After opening, you get the customer ID, a temporary net-banking password, the account number and the debit card details.
            </p>
          </Card>
        )}
      </div>
    </div>
  );
}
