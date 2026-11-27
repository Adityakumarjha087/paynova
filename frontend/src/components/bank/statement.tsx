"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, Printer, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input, Label, Select } from "@/components/ui/input";
import { bankApi, post, rawFetch } from "@/lib/api";
import { dateTime, rupees } from "@/lib/format";
import { useBank } from "./bank-frame";
import { downloadBlob, errorMessage } from "./bank-ui";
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
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Account statement</h1>
      <Card className="no-print">
        <CardContent className="grid gap-3 pt-5 sm:grid-cols-4">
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
          <div className="flex flex-wrap items-end gap-2">
            <Button variant="outline" size="sm" onClick={() => void exportCsv()} disabled={!acct}>
              <Download className="h-4 w-4" /> Export CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4" /> Print / Save as PDF
            </Button>
            <Button variant="ghost" size="sm" onClick={() => cheque.mutate()} disabled={!acct || cheque.isPending}>
              Request cheque book
            </Button>
          </div>
        </CardContent>
      </Card>
      {st.isLoading && <Skeleton className="h-64" />}
      {st.isError && <ErrorState message={errorMessage(st.error)} onRetry={() => void st.refetch()} />}
      {st.data && (
        <Card>
          <CardHeader>
            <CardTitle>
              {st.data.account.holder} · {st.data.account.account_number}
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              {bank.name} · IFSC {st.data.account.ifsc} · Closing balance {rupees(st.data.account.balance_paise)}
            </p>
          </CardHeader>
          <CardContent>
            {st.data.lines.length === 0 ? (
              <EmptyState title="No transactions in this period" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">Statement lines</caption>
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr className="border-b border-border">
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 pr-3 font-medium">Narration</th>
                      <th className="py-2 pr-3 font-medium">UTR</th>
                      <th className="py-2 pr-3 text-right font-medium">Debit</th>
                      <th className="py-2 pr-3 text-right font-medium">Credit</th>
                      <th className="py-2 text-right font-medium">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {st.data.lines.map((l) => (
                      <tr
                        key={l.id}
                        className="cursor-pointer border-b border-border/60 hover:bg-muted"
                        onClick={() => setSelected(l)}
                      >
                        <td className="whitespace-nowrap py-2 pr-3">{dateTime(l.date)}</td>
                        <td className="py-2 pr-3">
                          <button type="button" className="text-left hover:underline" onClick={() => setSelected(l)}>
                            {l.narration}
                          </button>
                        </td>
                        <td className="py-2 pr-3 font-mono text-xs">{l.utr ?? "—"}</td>
                        <td className="py-2 pr-3 text-right text-destructive">{l.debit_paise ? rupees(l.debit_paise) : ""}</td>
                        <td className="py-2 pr-3 text-right text-success">{l.credit_paise ? rupees(l.credit_paise) : ""}</td>
                        <td className="py-2 text-right">{rupees(l.balance_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {selected && <LineDetail line={selected} onClose={() => setSelected(null)} />}
    </div>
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
    <div role="dialog" aria-modal="true" aria-label="Transaction details" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Transaction details</CardTitle>
          <Button variant="ghost" size="icon" aria-label="Close details" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-3 gap-2 text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className="col-span-3 grid grid-cols-3 gap-2">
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
