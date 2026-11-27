"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { ApiError, post, staffApi } from "@/lib/api";
import { MOBILE_RE, dateTime, rupees, toPaise } from "@/lib/format";
import type { Txn } from "@/lib/types";
import { useStaff } from "./staff-shell";
import type { AuditRow, StaffCustomerDetail, StaffCustomerRow, StaffDispute } from "./staff-types";

function msg(err: unknown): string {
  return err instanceof ApiError ? err.message : "Request failed";
}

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
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold">Customers</h1>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cust-search">Search customers</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
              <Input id="cust-search" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, customer ID, mobile" />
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
        </div>
      </div>
      {list.isLoading && <Skeleton className="h-64" />}
      {list.isError && <ErrorState message={msg(list.error)} onRetry={() => void list.refetch()} />}
      {list.data && list.data.length === 0 && <EmptyState title="No customers match" />}
      {list.data && list.data.length > 0 && (
        <Card>
          <CardContent className="overflow-x-auto pt-5">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-2 pr-3 font-medium">Customer</th>
                  <th className="py-2 pr-3 font-medium">ID</th>
                  <th className="py-2 pr-3 font-medium">Bank</th>
                  <th className="py-2 pr-3 font-medium">Mobile</th>
                  <th className="py-2 pr-3 text-right font-medium">Accounts</th>
                  <th className="py-2 pr-3 text-right font-medium">Balance</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((c) => (
                  <tr key={c.id} className="border-b border-border/60 hover:bg-muted">
                    <td className="py-2 pr-3">
                      <Link href={`/staff/customers/${c.id}`} className="font-medium text-primary hover:underline">
                        {c.full_name}
                      </Link>
                    </td>
                    <td className="py-2 pr-3 font-mono text-xs">{c.customer_id}</td>
                    <td className="py-2 pr-3">{c.bank_code}</td>
                    <td className="py-2 pr-3">{c.mobile}</td>
                    <td className="py-2 pr-3 text-right">{c.accounts}</td>
                    <td className="py-2 pr-3 text-right">{rupees(c.total_balance_paise)}</td>
                    <td className="py-2">{c.frozen ? <Badge tone="danger">frozen</Badge> : <Badge tone="success">active</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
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
  if (detail.isLoading) return <Skeleton className="h-64" />;
  if (detail.isError || !detail.data) return <ErrorState message={msg(detail.error)} />;
  const { customer, accounts, recent } = detail.data;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/staff" className="text-sm text-primary hover:underline">
          ← All customers
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">{customer.full_name}</h1>
        <p className="text-sm text-muted-foreground">
          {customer.customer_id} · {customer.bank_code} · {customer.mobile} · KYC {customer.kyc_status}
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {accounts.map((a) => (
          <Card key={a.id}>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="capitalize">{a.label}</CardTitle>
                <StatusBadge status={a.status} />
              </div>
              <CardDescription className="font-mono">
                {a.account_number} · {a.ifsc}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-2xl font-semibold">{rupees(a.balance_paise)}</p>
              <div className="flex gap-2">
                {a.status === "frozen" ? (
                  <Button size="sm" onClick={() => action.mutate({ acct: a.id, act: "unfreeze" })}>
                    Unfreeze account
                  </Button>
                ) : (
                  <Button size="sm" variant="destructive" onClick={() => action.mutate({ acct: a.id, act: "freeze" })}>
                    Freeze account
                  </Button>
                )}
              </div>
              <DepositForm accountId={a.id} onDone={refresh} />
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Recent transactions</CardTitle>
        </CardHeader>
        <CardContent>
          <TxnTable txns={recent} />
        </CardContent>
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
      className="flex flex-wrap items-end gap-2 border-t border-border pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (paise) dep.mutate();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`dep-amt-${accountId}`}>Deposit amount (₹)</Label>
        <Input id={`dep-amt-${accountId}`} className="w-36" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <div className="flex flex-1 flex-col gap-1.5">
        <Label htmlFor={`dep-note-${accountId}`}>Deposit note</Label>
        <Input id={`dep-note-${accountId}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} />
      </div>
      <Button type="submit" size="sm" disabled={!paise || dep.isPending}>
        Credit deposit
      </Button>
    </form>
  );
}

export function TxnTable({ txns }: { txns: Txn[] }) {
  if (!txns.length) return <EmptyState title="No transactions" />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th className="py-2 pr-3 font-medium">Time</th>
            <th className="py-2 pr-3 font-medium">UTR</th>
            <th className="py-2 pr-3 font-medium">Type</th>
            <th className="py-2 pr-3 font-medium">Payer</th>
            <th className="py-2 pr-3 font-medium">Payee</th>
            <th className="py-2 pr-3 text-right font-medium">Amount</th>
            <th className="py-2 pr-3 font-medium">Status</th>
            <th className="py-2 font-medium">Reason</th>
          </tr>
        </thead>
        <tbody>
          {txns.map((t) => (
            <tr key={t.id} className="border-b border-border/60 align-top">
              <td className="whitespace-nowrap py-2 pr-3">{dateTime(t.created_at)}</td>
              <td className="py-2 pr-3 font-mono text-xs">{t.utr}</td>
              <td className="py-2 pr-3">
                {t.type} <span className="text-xs text-muted-foreground">{t.channel}</span>
              </td>
              <td className="py-2 pr-3">
                {t.payer_name}
                <span className="block text-xs text-muted-foreground">{t.payer_vpa ?? t.payer_bank}</span>
              </td>
              <td className="py-2 pr-3">
                {t.payee_name}
                <span className="block text-xs text-muted-foreground">{t.payee_vpa ?? t.payee_bank}</span>
              </td>
              <td className="py-2 pr-3 text-right">{rupees(t.amount_paise)}</td>
              <td className="py-2 pr-3">
                <StatusBadge status={t.status} />
              </td>
              <td className="py-2 text-xs text-muted-foreground">
                {t.failure_code ? `${t.failure_code}: ${t.failure_reason}` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Switch transactions</h1>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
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
        <div className="flex flex-col gap-1.5">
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
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="tx-q">UTR or UPI ID</Label>
          <Input id="tx-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="123456789012" />
        </div>
        <Button variant="outline" size="sm" onClick={() => setStatus("REVERSED")}>
          Show reversals
        </Button>
      </div>
      {list.isLoading && <Skeleton className="h-64" />}
      {list.isError && <ErrorState message={msg(list.error)} />}
      {list.data && (
        <Card>
          <CardContent className="pt-5">
            <TxnTable txns={list.data} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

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
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold">Dispute queue</h1>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="dsp-status">Show</Label>
          <Select id="dsp-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="OPEN">Open</option>
            <option value="RESOLVED_REFUND">Refunded</option>
            <option value="REJECTED">Rejected</option>
            <option value="">All</option>
          </Select>
        </div>
      </div>
      {list.isLoading && <Skeleton className="h-48" />}
      {list.isError && <ErrorState message={msg(list.error)} />}
      {list.data?.length === 0 && <EmptyState title="No disputes here" />}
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
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>{rupees(d.txn.amount_paise)} · {d.reason.replace(/_/g, " ")}</CardTitle>
          <StatusBadge status={d.status} />
        </div>
        <CardDescription>
          {d.txn.payer_name} → {d.txn.payee_name} · UTR <span className="font-mono">{d.txn.utr}</span> · raised {dateTime(d.created_at)}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {d.description && <p className="text-sm">“{d.description}”</p>}
        {d.status === "OPEN" ? (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`note-${d.id}`}>Resolution note</Label>
              <Textarea id={`note-${d.id}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <div className="flex gap-2">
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

export function AuditView() {
  const list = useQuery({ queryKey: ["staff-audit"], queryFn: () => staffApi<AuditRow[]>("/api/staff/audit?limit=200") });
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Audit log</h1>
      {list.isLoading && <Skeleton className="h-64" />}
      {list.isError && <ErrorState message={msg(list.error)} />}
      {list.data?.length === 0 && <EmptyState title="No audit entries" />}
      {list.data && list.data.length > 0 && (
        <Card>
          <CardContent className="overflow-x-auto pt-5">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-2 pr-3 font-medium">Time</th>
                  <th className="py-2 pr-3 font-medium">Actor</th>
                  <th className="py-2 pr-3 font-medium">Action</th>
                  <th className="py-2 pr-3 font-medium">Target</th>
                  <th className="py-2 pr-3 font-medium">Details</th>
                  <th className="py-2 font-medium">IP</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((a) => (
                  <tr key={a.id} className="border-b border-border/60">
                    <td className="whitespace-nowrap py-2 pr-3">{dateTime(a.created_at)}</td>
                    <td className="py-2 pr-3">{a.actor_kind}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{a.action}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{a.target ?? ""}</td>
                    <td className="py-2 pr-3 text-xs text-muted-foreground">{Object.keys(a.meta).length ? JSON.stringify(a.meta) : ""}</td>
                    <td className="py-2 text-xs">{a.ip ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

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
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Open a new customer account</CardTitle>
          <CardDescription>Creates the customer, a savings/current account and a debit card.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (mobileOk && depositOk) open.mutate();
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-name">Full name</Label>
              <Input id="new-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-mobile">Mobile number</Label>
              <Input id="new-mobile" inputMode="numeric" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ""))} aria-invalid={mobile !== "" && !mobileOk} required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-email">Email (optional)</Label>
              <Input id="new-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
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
            <Button type="submit" disabled={!mobileOk || !depositOk || open.isPending}>
              {open.isPending ? "Opening…" : "Open account"}
            </Button>
          </form>
        </CardContent>
      </Card>
      {result && (
        <Card role="status" data-testid="open-result">
          <CardHeader>
            <CardTitle>Account opened — share these details once</CardTitle>
            <CardDescription>The temporary password is not shown again.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-2 text-sm">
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
                <div key={k} className="grid grid-cols-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="font-mono font-medium" data-testid={`open-${k.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
                    {v}
                  </dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
