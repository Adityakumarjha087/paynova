"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight, BookOpen, Download, Printer, ScrollText, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input, Label, Select } from "@/components/ui/input";
import { bankApi, post, rawFetch } from "@/lib/api";
import { dateTime, rupees } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useBank } from "./bank-frame";
import { PageHeader, downloadBlob, errorMessage } from "./bank-ui";
import type { StatementLine } from "./bank-types";
import { useBankMe } from "./dashboard";

interface Statement {
  account: { id: string; account_number: string; ifsc: string; holder: string; balance_paise: number; label: string };
  lines: StatementLine[];
}

function toIso(date: string, endOfDay = false): string | undefined {
  if (!date) return undefined;
  const d = new Date(`${date}T00:00:00`);
  if (endOfDay) d.setDate(d.getDate() + 1);
  return d.toISOString();
}

export function StatementView() {
  const bank = useBank();
  const me = useBankMe();
  const search = useSearchParams();
  const [accountId, setAccountId] = useState<string>(search.get("account") ?? "");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selected, setSelected] = useState<StatementLine | null>(null);
  const acct = accountId || me.data?.accounts[0]?.id || "";

  const qs = new URLSearchParams();
  const s = toIso(from);
  const e = toIso(to, true);
  if (s) qs.set("start", s);
  if (e) qs.set("end", e);
  const st = useQuery({
    queryKey: ["bank-statement", bank.code, acct, from, to],
    queryFn: () => bankApi<Statement>(bank.code, `/accounts/${acct}/statement?${qs.toString()}`),
    enabled: !!acct,
  });

  const cheque = useMutation({
    mutationFn: () => bankApi<{ reference: string; message: string }>(bank.code, `/accounts/${acct}/cheque-book`, post()),
    onSuccess: (r) => toast.success(`Cheque book requested (${r.reference})`, { description: r.message }),
    onError: (err) => toast.error(errorMessage(err)),
  });

  const exportCsv = async () => {
    const q = new URLSearchParams(qs);
    q.set("format", "csv");
    try {
      const res = await rawFetch(`/api/bank/${bank.code}/accounts/${acct}/statement?${q.toString()}`, {}, `bank:${bank.code}`);
      await downloadBlob(res, `statement-${bank.code}-${st.data?.account.account_number.slice(-4) ?? "acct"}.csv`);
    } catch (err) {
      toast.error(errorMessage(err, "Export failed"));
    }
  };

  if (me.isLoading) return <Skeleton className="h-64" />;
  const lines = st.data?.lines ?? [];
  const totalIn = lines.reduce((sum, l) => sum + l.credit_paise, 0);
  const totalOut = lines.reduce((sum, l) => sum + l.debit_paise, 0);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Account statement"
        description="Filter by date, export to CSV or print. Tap a row for details."
        icon={<ScrollText className="h-5 w-5" />}
      />
      <Card className="no-print">
        <CardContent className="grid gap-3 pt-5 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr]">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="st-account">Account</Label>
            <Select id="st-account" value={acct} onChange={(e) => setAccountId(e.target.value)}>
              {me.data?.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} · {a.account_number}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="st-from">From date</Label>
            <Input id="st-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="st-to">To date</Label>
            <Input id="st-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-3 sm:col-span-2 lg:col-span-3">
            <Button variant="outline" size="sm" onClick={() => void exportCsv()} disabled={!acct}>
              <Download className="h-4 w-4" /> Export CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4" /> Print / Save as PDF
            </Button>
            <Button variant="ghost" size="sm" onClick={() => cheque.mutate()} disabled={!acct || cheque.isPending}>
              <BookOpen className="h-4 w-4" /> Request cheque book
            </Button>
            {(from || to) && (
              <Button variant="ghost" size="sm" className="ml-auto" onClick={() => { setFrom(""); setTo(""); }}>
                <X className="h-4 w-4" /> Clear dates
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
      {st.isLoading && <StatementSkeleton />}
      {st.isError && <ErrorState message={errorMessage(st.error)} onRetry={() => void st.refetch()} />}
      {st.data && (
        <Card className="overflow-hidden">
          <CardHeader className="gap-4 border-b border-border/70 pb-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <CardTitle className="truncate">
                  {st.data.account.holder} · {st.data.account.account_number}
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                  {bank.name} · IFSC {st.data.account.ifsc} · Closing balance {rupees(st.data.account.balance_paise)}
                </p>
              </div>
            </div>
            <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
              <div className="rounded-xl bg-success/10 px-3 py-2">
                <dt className="flex items-center gap-1 text-xs font-semibold text-success">
                  <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden /> Money in
                </dt>
                <dd className="font-bold tabular-nums">{rupees(totalIn)}</dd>
              </div>
              <div className="rounded-xl bg-destructive/10 px-3 py-2">
                <dt className="flex items-center gap-1 text-xs font-semibold text-destructive">
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden /> Money out
                </dt>
                <dd className="font-bold tabular-nums">{rupees(totalOut)}</dd>
              </div>
              <div className="rounded-xl bg-primary/10 px-3 py-2">
                <dt className="text-xs font-semibold text-primary">Closing balance</dt>
                <dd className="font-bold tabular-nums">{rupees(st.data.account.balance_paise)}</dd>
              </div>
            </dl>
          </CardHeader>
          {lines.length === 0 ? (
            <div className="p-5">
              <EmptyState title="No transactions in this period" description="Try a wider date range or another account." />
            </div>
          ) : (
            <div className="max-h-[65vh] overflow-auto print:max-h-none">
              <table className="w-full min-w-[820px] text-sm">
                <caption className="sr-only">Statement lines</caption>
                <thead className="sticky top-0 z-10 bg-card/95 text-left text-[11px] uppercase tracking-wide text-muted-foreground backdrop-blur">
                  <tr className="border-b border-border">
                    <th scope="col" className="py-3 pl-5 pr-3 font-semibold">Date</th>
                    <th scope="col" className="py-3 pr-3 font-semibold">Narration</th>
                    <th scope="col" className="py-3 pr-3 font-semibold">UTR</th>
                    <th scope="col" className="py-3 pr-3 text-right font-semibold">Debit</th>
                    <th scope="col" className="py-3 pr-3 text-right font-semibold">Credit</th>
                    <th scope="col" className="py-3 pr-5 text-right font-semibold">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr
                      key={l.id}
                      data-testid="statement-row"
                      className="cursor-pointer border-b border-border/50 transition-colors even:bg-muted/30 hover:bg-primary/5"
                      onClick={() => setSelected(l)}
                    >
                      <td className="whitespace-nowrap py-3 pl-5 pr-3 text-muted-foreground">{dateTime(l.date)}</td>
                      <td className="py-3 pr-3">
                        <span className="flex items-center gap-2">
                          <span
                            aria-hidden
                            className={cn(
                              "flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                              l.credit_paise ? "bg-success/12 text-success" : "bg-destructive/10 text-destructive",
                            )}
                          >
                            {l.credit_paise ? <ArrowDownLeft className="h-3.5 w-3.5" /> : <ArrowUpRight className="h-3.5 w-3.5" />}
                          </span>
                          <button type="button" className="rounded text-left font-medium hover:underline" onClick={() => setSelected(l)}>
                            {l.narration}
                          </button>
                          {l.channel === "upi" && (
                            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">UPI</span>
                          )}
                        </span>
                      </td>
                      <td className="py-3 pr-3 font-mono text-xs text-muted-foreground">{l.utr ?? "—"}</td>
                      <td className="whitespace-nowrap py-3 pr-3 text-right font-semibold tabular-nums text-destructive">{l.debit_paise ? `−${rupees(l.debit_paise)}` : ""}</td>
                      <td className="whitespace-nowrap py-3 pr-3 text-right font-semibold tabular-nums text-success">{l.credit_paise ? `+${rupees(l.credit_paise)}` : ""}</td>
                      <td className="whitespace-nowrap py-3 pr-5 text-right tabular-nums">{rupees(l.balance_paise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {selected && <LineDetail line={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function StatementSkeleton() {
  return (
    <Card className="p-5" role="status" aria-label="Loading statement">
      <Skeleton className="h-6 w-1/2" />
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-14" />
        ))}
      </div>
      <div className="mt-5 flex flex-col gap-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    </Card>
  );
}

function LineDetail({ line, onClose }: { line: StatementLine; onClose: () => void }) {
  const rows: [string, string][] = [
    ["Date", dateTime(line.date)],
    ["Mode", line.channel === "upi" ? "UPI" : line.mode],
    ["UTR / reference", line.utr ?? "—"],
    ["Counterparty", line.counterparty ?? "—"],
    [line.credit_paise ? "Credit" : "Debit", rupees(line.credit_paise || line.debit_paise)],
    ["Balance after", rupees(line.balance_paise)],
    ["Narration", line.narration],
  ];
  return (
    <div role="dialog" aria-modal="true" aria-label="Transaction details" className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-sm sm:items-center">
      <Card className="animate-fade-up w-full max-w-md shadow-2xl">
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Transaction details</CardTitle>
          <Button variant="ghost" size="icon" aria-label="Close details" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </CardHeader>
        <CardContent>
          <p className={cn("mb-4 text-3xl font-extrabold tracking-tight tabular-nums", line.credit_paise ? "text-success" : "text-foreground")}>
            {line.credit_paise ? "+" : "−"}
            {rupees(line.credit_paise || line.debit_paise)}
          </p>
          <dl className="grid grid-cols-3 gap-2 text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className="col-span-3 grid grid-cols-3 gap-2 border-b border-border/50 pb-2 last:border-0">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="col-span-2 break-words font-medium">{v}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
