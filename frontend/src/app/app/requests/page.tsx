"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AccountPicker } from "@/components/app/account-picker";
import { BackHeader } from "@/components/app/app-shell";
import { PaymentResult } from "@/components/app/payment-result";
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

  useEffect(() => {
    const primary = me.data?.linked_accounts.find((l) => l.is_primary);
    if (primary && !source) setSource(primary.id);
  }, [me.data, source]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["collect"] });

  const approve = async (pin: string) => {
    if (!approving) return;
    setBusy(true);
    try {
      const t = await psp<Txn>(`/collect/${approving.id}/approve`, post({ linked_account_id: source, pin }));
      setResult(t);
      setApproving(null);
      setError(null);
      void refresh();
    } catch (err) {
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

  if (result) return <PaymentResult txn={result} />;
  if (approving && me.data) {
    return (
      <div className="space-y-4">
        <BackHeader title="Approve request" />
        <div className="text-center">
          <p className="text-sm text-muted-foreground">{approving.requester_name} ({approving.requester_vpa})</p>
          <p className="text-3xl font-bold">{rupees(approving.amount_paise)}</p>
          {approving.note && <p className="text-sm">{approving.note}</p>}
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
        <Link href="/app/request" className="text-sm text-primary">New request</Link>
      </BackHeader>
      <div role="tablist" className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 text-sm">
        {(["incoming", "outgoing"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)} className={cn("rounded-lg py-2 capitalize", tab === t ? "bg-card font-medium shadow-sm" : "text-muted-foreground")}>
            {t === "incoming" ? "To pay" : "Sent by me"}
          </button>
        ))}
      </div>
      {collects.isLoading && <Skeleton className="h-24" />}
      {collects.isSuccess && list.length === 0 && <EmptyState title="No requests" />}
      <div className="space-y-2">
        {list.map((c) => (
          <Card key={c.id} className="p-4" data-testid="collect-card">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-medium">{tab === "incoming" ? c.requester_name : c.payer_name}</p>
                <p className="text-xs text-muted-foreground">{tab === "incoming" ? c.requester_vpa : c.payer_vpa} · {relative(c.created_at)}</p>
                {c.note && <p className="mt-1 text-sm">{c.note}</p>}
              </div>
              <div className="text-right">
                <p className="font-semibold">{rupees(c.amount_paise)}</p>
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
        ))}
      </div>
    </div>
  );
}
