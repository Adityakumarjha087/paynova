"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, CheckCircle2, Clock, Trash2, XCircle } from "lucide-react";
import { FadeIn } from "@/components/motion/transitions";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status-badge";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, EmptyState, Skeleton } from "@/components/ui/feedback";
import { Input, Label, Select } from "@/components/ui/input";
import { bankApi, del, newIdempotencyKey, post } from "@/lib/api";
import { IFSC_RE, dateTime, rupees, toPaise } from "@/lib/format";
import type { Txn } from "@/lib/types";
import { useBank } from "./bank-frame";
import { PageHeader, errorMessage } from "./bank-ui";
import type { Beneficiary } from "./bank-types";
import { useBankMe } from "./dashboard";

export function TransferView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Fund transfer"
        description="Send money over NEFT or IMPS to any simulated bank."
        icon={<ArrowLeftRight className="h-5 w-5" />}
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <TransferForm />
        <BeneficiaryPanel />
      </div>
    </div>
  );
}

function useBeneficiaries() {
  const bank = useBank();
  return useQuery({
    queryKey: ["bank-beneficiaries", bank.code],
    queryFn: () => bankApi<Beneficiary[]>(bank.code, "/beneficiaries"),
  });
}

function TransferForm() {
  const bank = useBank();
  const qc = useQueryClient();
  const me = useBankMe();
  const bens = useBeneficiaries();
  const [from, setFrom] = useState("");
  const [benId, setBenId] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<"NEFT" | "IMPS">("IMPS");
  const [remarks, setRemarks] = useState("");
  const [idem, setIdem] = useState(newIdempotencyKey);
  const [result, setResult] = useState<Txn | null>(null);

  const fromId = from || me.data?.accounts[0]?.id || "";
  const ben = bens.data?.find((b) => b.id === (benId || bens.data?.[0]?.id));
  const paise = toPaise(amount);

  const send = useMutation({
    mutationFn: () =>
      bankApi<Txn>(
        bank.code,
        "/transfers",
        post(
          { from_account_id: fromId, beneficiary_id: ben?.id, amount, mode, remarks: remarks || null },
          { "Idempotency-Key": idem },
        ),
      ),
    onSuccess: (t) => {
      setResult(t);
      setIdem(newIdempotencyKey());
      setAmount("");
      setRemarks("");
      void qc.invalidateQueries({ queryKey: ["bank-me", bank.code] });
      if (t.status === "SUCCESS") toast.success(`Transferred ${rupees(t.amount_paise)}`);
      else toast.error(`${t.failure_code}: ${t.failure_reason}`);
    },
    onError: (err) => toast.error(errorMessage(err, "Transfer failed")),
  });

  if (me.isLoading || bens.isLoading) return <Skeleton className="h-72" />;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Send money (NEFT / IMPS)</CardTitle>
        <CardDescription>To any account at any simulated bank via a saved beneficiary.</CardDescription>
      </CardHeader>
      <CardContent>
        {!bens.data?.length ? (
          <EmptyState title="Add a beneficiary first" description="Beneficiaries can receive money once added." />
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (paise && ben) send.mutate();
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tr-from">From account</Label>
              <Select id="tr-from" value={fromId} onChange={(e) => setFrom(e.target.value)}>
                {me.data?.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label} · {a.account_number} · {rupees(a.balance_paise)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tr-beneficiary">Beneficiary</Label>
              <Select id="tr-beneficiary" value={ben?.id ?? ""} onChange={(e) => setBenId(e.target.value)}>
                {bens.data.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.nickname || b.name} · {b.account_number} · {b.ifsc}
                  </option>
                ))}
              </Select>
              {ben?.cooling && (
                <p className="flex items-start gap-1.5 rounded-lg bg-warning/10 px-2.5 py-1.5 text-xs text-warning">
                  <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> New beneficiary: transfers are limited to{" "}
                  {rupees(ben.cooling_limit_paise)} until {dateTime(ben.active_after)}.
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tr-amount">Amount (₹)</Label>
                <Input
                  id="tr-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  aria-invalid={amount !== "" && !paise}
                  required
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tr-mode">Transfer mode</Label>
                <Select id="tr-mode" value={mode} onChange={(e) => setMode(e.target.value as "NEFT" | "IMPS")}>
                  <option value="IMPS">IMPS (instant)</option>
                  <option value="NEFT">NEFT</option>
                </Select>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tr-remarks">Remarks</Label>
              <Input id="tr-remarks" value={remarks} maxLength={80} onChange={(e) => setRemarks(e.target.value)} />
            </div>
            {amount !== "" && !paise && (
              <p role="alert" className="text-sm text-destructive">
                Enter an amount greater than zero with at most 2 decimals.
              </p>
            )}
            <Button type="submit" size="lg" disabled={!paise || !ben || send.isPending}>
              {send.isPending ? "Processing…" : "Transfer now"}
            </Button>
          </form>
        )}
        {result && (
          <FadeIn
            key={result.id}
            className={
              "mt-5 rounded-2xl border p-4 " +
              (result.status === "SUCCESS" ? "border-success/30 bg-success/5" : "border-destructive/30 bg-destructive/5")
            }
            role="status"
            data-testid="transfer-result"
          >
            <div className="flex items-start justify-between gap-3">
              <p className="flex items-start gap-2.5 font-semibold">
                {result.status === "SUCCESS" ? (
                  <CheckCircle2 className="h-6 w-6 shrink-0 text-success" aria-hidden />
                ) : (
                  <XCircle className="h-6 w-6 shrink-0 text-destructive" aria-hidden />
                )}
                <span>
                  {result.type} {rupees(result.amount_paise)} to {result.payee_name}
                </span>
              </p>
              <StatusBadge status={result.status} />
            </div>
            <p className="mt-2 pl-8 text-sm text-muted-foreground">
              UTR <span className="font-mono font-medium text-foreground">{result.utr}</span>
            </p>
            {result.failure_reason && <p className="mt-1 pl-8 text-sm text-destructive">{result.failure_reason}</p>}
          </FadeIn>
        )}
      </CardContent>
    </Card>
  );
}

function BeneficiaryPanel() {
  const bank = useBank();
  const qc = useQueryClient();
  const bens = useBeneficiaries();
  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  const [account, setAccount] = useState("");
  const [ifsc, setIfsc] = useState("");
  const ifscOk = IFSC_RE.test(ifsc.toUpperCase());
  const accountOk = /^\d{9,18}$/.test(account);

  const add = useMutation({
    mutationFn: () =>
      bankApi<Beneficiary & { registered_name: string | null }>(
        bank.code,
        "/beneficiaries",
        post({ name, nickname: nickname || null, account_number: account, ifsc: ifsc.toUpperCase() }),
      ),
    onSuccess: (b) => {
      toast.success(`Beneficiary added (registered name: ${b.registered_name ?? b.name})`, {
        description: "A cooling period applies to new beneficiaries.",
      });
      setName("");
      setNickname("");
      setAccount("");
      setIfsc("");
      void qc.invalidateQueries({ queryKey: ["bank-beneficiaries", bank.code] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => bankApi<void>(bank.code, `/beneficiaries/${id}`, del),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["bank-beneficiaries", bank.code] }),
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Beneficiaries</CardTitle>
        <CardDescription>
          New beneficiaries have a cooling period during which transfers are capped.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (ifscOk && accountOk) add.mutate();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ben-name">Beneficiary name</Label>
            <Input id="ben-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ben-nickname">Nickname (optional)</Label>
            <Input id="ben-nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ben-account">Account number</Label>
            <Input
              id="ben-account"
              inputMode="numeric"
              value={account}
              onChange={(e) => setAccount(e.target.value.replace(/\D/g, ""))}
              aria-invalid={account !== "" && !accountOk}
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ben-ifsc">IFSC</Label>
            <Input
              id="ben-ifsc"
              value={ifsc}
              onChange={(e) => setIfsc(e.target.value.toUpperCase())}
              aria-invalid={ifsc !== "" && !ifscOk}
              placeholder="MERB0123456"
              required
            />
          </div>
          <Button type="submit" className="sm:col-span-2" disabled={!ifscOk || !accountOk || add.isPending}>
            {add.isPending ? "Adding…" : "Add beneficiary"}
          </Button>
        </form>
        {bens.data?.length ? (
          <ul className="flex flex-col gap-2">
            {bens.data.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/30 px-3 py-2.5 text-sm">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={b.name} size="sm" />
                  <div className="min-w-0">
                  <p className="truncate font-medium">
                    {b.name} {b.nickname && <span className="text-muted-foreground">({b.nickname})</span>}
                  </p>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {b.account_number} · {b.ifsc}
                  </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {b.cooling ? <Badge tone="warning">Cooling</Badge> : <Badge tone="success">Active</Badge>}
                  <Button variant="ghost" size="icon" aria-label={`Remove ${b.name}`} onClick={() => remove.mutate(b.id)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No beneficiaries yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
