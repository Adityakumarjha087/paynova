"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AccountPicker } from "@/components/app/account-picker";
import { BackHeader } from "@/components/app/app-shell";
import { PaymentProcessing, PaymentResult } from "@/components/app/payment-result";
import { StaggerItem, StaggerList } from "@/components/motion/transitions";
import { Avatar } from "@/components/ui/avatar";
import { PinPad } from "@/components/pin-pad";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { ApiError, post, psp } from "@/lib/api";
import { relative, rupees } from "@/lib/format";
import { useCollects, useMe } from "@/lib/psp-hooks";
import type { Collect, Txn } from "@/lib/types";
import { cn } from "@/lib/utils";

export default function Requests() {
  const qc = useQueryClient();
  const me = useMe();
  const collects = useCollects();
  const [tab, setTab] = useState<"incoming" | "outgoing">("incoming");
  const [approving, setApproving] = useState<Collect | null>(null);
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Txn | null>(null);
  const [processing, setProcessing] = useState<Collect | null>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const primary = me.data?.linked_accounts.find((l) => l.is_primary);
    if (primary && !source) setSource(primary.id);
  }, [me.data, source]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["collect"] });

  const approve = async (pin: string) => {
    if (!approving) return;
    setBusy(true);
    const c = approving;
    setProcessing(c);
    setRevealed(false);
    try {
      const t = await psp<Txn>(`/collect/${c.id}/approve`, post({ linked_account_id: source, pin }));
      setResult(t);
      setApproving(null);
      setError(null);
      void refresh();
    } catch (err) {
      setProcessing(null);
      setError(err instanceof ApiError ? err.message : "Could not approve");
    } finally {
      setBusy(false);
    }
  };

  const decline = async (c: Collect) => {
    try {
      await psp(`/collect/${c.id}/decline`, post());
      toast.success("Request declined");
      void refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not decline");
    }
  };

  if (result && revealed) return <PaymentResult txn={result} />;
  if (processing)
    return (
      <PaymentProcessing
        txn={result}
        amountPaise={processing.amount_paise}
        payeeName={processing.requester_name}
        payerBank={me.data?.linked_accounts.find((l) => l.id === source)?.account.bank_name}
        onFinished={() => setRevealed(true)}
      />
    );
  if (approving && me.data) {
    return (
      <div className="space-y-4">
        <BackHeader title="Approve request" />
        <div className="flex flex-col items-center text-center">
          <Avatar name={approving.requester_name} seed={approving.requester_vpa} size="lg" />
          <p className="mt-2 text-sm text-muted-foreground"><span className="font-semibold text-foreground">{approving.requester_name}</span> ({approving.requester_vpa}) requested</p>
          <p className="text-4xl font-extrabold tracking-tight">{rupees(approving.amount_paise)}</p>
          {approving.note && <p className="mt-1 rounded-full bg-muted px-3 py-0.5 text-sm">{approving.note}</p>}
        </div>
        <AccountPicker me={me.data} value={source} onChange={setSource} />
        <PinPad title="Enter UPI PIN to approve" busy={busy} error={error} onSubmit={approve} onCancel={() => setApproving(null)} />
      </div>
    );
  }

  const list = collects.data?.[tab] ?? [];
  return (
    <div>
      <BackHeader title="Payment requests">
        <Link href="/app/request" className="rounded-lg px-2 py-1 text-sm font-semibold text-primary hover:bg-primary/10">New request</Link>
      </BackHeader>
      <div role="tablist" className="mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-muted p-1 text-sm">
        {(["incoming", "outgoing"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)} className={cn("rounded-xl py-2.5 capitalize transition", tab === t ? "bg-card font-semibold shadow-sm" : "text-muted-foreground")}>
            {t === "incoming" ? "To pay" : "Sent by me"}
          </button>
        ))}
      </div>
      {collects.isLoading && <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>}
      {collects.isSuccess && list.length === 0 && <EmptyState title="No requests" />}
      <StaggerList key={tab} className="space-y-3">
        {list.map((c) => (
          <StaggerItem key={c.id}>
          <Card className="p-4" data-testid="collect-card">
            <div className="flex items-start justify-between gap-3">
              <Avatar name={tab === "incoming" ? c.requester_name : c.payer_name} seed={tab === "incoming" ? c.requester_vpa : c.payer_vpa} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{tab === "incoming" ? c.requester_name : c.payer_name}</p>
                <p className="text-xs text-muted-foreground">{tab === "incoming" ? c.requester_vpa : c.payer_vpa} · {relative(c.created_at)}</p>
                {c.note && <p className="mt-1 text-sm">{c.note}</p>}
              </div>
              <div className="text-right">
                <p className="text-lg font-extrabold tracking-tight">{rupees(c.amount_paise)}</p>
                <StatusBadge status={c.status} />
              </div>
            </div>
            {tab === "incoming" && c.status === "PENDING" && (
              <div className="mt-3 flex gap-2">
                <Button className="flex-1" onClick={() => { setApproving(c); setError(null); }}>Pay {rupees(c.amount_paise)}</Button>
                <Button variant="outline" className="flex-1" onClick={() => decline(c)}>Decline</Button>
              </div>
            )}
            {c.status === "PENDING" && <p className="mt-2 text-xs text-muted-foreground">Expires {new Date(c.expires_at).toLocaleString("en-IN")}</p>}
          </Card>
          </StaggerItem>
        ))}
      </StaggerList>
    </div>
  );
}
