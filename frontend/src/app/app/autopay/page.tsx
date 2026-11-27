"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AccountPicker } from "@/components/app/account-picker";
import { BackHeader } from "@/components/app/app-shell";
import { PinPad } from "@/components/pin-pad";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { Input, Label, Select } from "@/components/ui/input";
import { ApiError, post, psp } from "@/lib/api";
import { VPA_RE, dateTime, rupees, toPaise } from "@/lib/format";
import { useMe } from "@/lib/psp-hooks";
import type { Mandate } from "@/lib/types";

export default function AutoPay() {
  const qc = useQueryClient();
  const me = useMe();
  const mandates = useQuery({ queryKey: ["mandates"], queryFn: () => psp<Mandate[]>("/mandates") });
  const [creating, setCreating] = useState(false);
  const [pinStep, setPinStep] = useState(false);
  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState("");
  const [frequency, setFrequency] = useState("monthly");
  const [note, setNote] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const p = me.data?.linked_accounts.find((l) => l.is_primary);
    if (p && !source) setSource(p.id);
  }, [me.data, source]);

  const next = (e: React.FormEvent) => {
    e.preventDefault();
    if (!VPA_RE.test(payee.trim().toLowerCase())) return setError("Enter a valid UPI ID");
    if (!toPaise(amount)) return setError("Enter a valid amount");
    setError(null);
    setPinStep(true);
  };

  const create = async (pin: string) => {
    try {
      await psp("/mandates", post({ linked_account_id: source, pin, payee_vpa: payee.trim().toLowerCase(), amount: (toPaise(amount)! / 100).toFixed(2), frequency, note: note || null }));
      toast.success("AutoPay set up. The first debit runs shortly.");
      setPinStep(false);
      setCreating(false);
      void qc.invalidateQueries({ queryKey: ["mandates"] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create mandate");
      if (!(err instanceof ApiError && err.code === "ZM")) setPinStep(false);
    }
  };

  const act = async (m: Mandate, action: string) => {
    try {
      await psp(`/mandates/${m.id}/${action}`, post());
      void qc.invalidateQueries({ queryKey: ["mandates"] });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Action failed");
    }
  };

  if (pinStep) return <PinPad title="Authorise AutoPay with UPI PIN" subtitle={`${rupees(toPaise(amount) ?? 0)} ${frequency} to ${payee}`} error={error} onSubmit={create} onCancel={() => setPinStep(false)} />;

  return (
    <div className="space-y-4">
      <BackHeader title="AutoPay mandates">{!creating && <Button size="sm" onClick={() => setCreating(true)}>New</Button>}</BackHeader>
      {creating && me.data && (
        <form onSubmit={next} className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="space-y-1.5"><Label htmlFor="m-payee">Payee UPI ID</Label><Input id="m-payee" value={payee} onChange={(e) => setPayee(e.target.value)} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="m-amount">Amount (₹)</Label><Input id="m-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /></div>
            <div className="space-y-1.5"><Label htmlFor="m-freq">Frequency</Label><Select id="m-freq" value={frequency} onChange={(e) => setFrequency(e.target.value)}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></Select></div>
          </div>
          <div className="space-y-1.5"><Label htmlFor="m-note">Purpose</Label><Input id="m-note" value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} placeholder="Subscription" /></div>
          <AccountPicker me={me.data} value={source} onChange={setSource} label="Debit from" />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2"><Button type="submit">Continue</Button><Button type="button" variant="ghost" onClick={() => setCreating(false)}>Cancel</Button></div>
        </form>
      )}
      {mandates.isLoading && <Skeleton className="h-24" />}
      {mandates.data?.length === 0 && !creating && <EmptyState title="No AutoPay mandates" description="Automate rent, subscriptions and SIPs. Debits run on schedule without a PIN each time." />}
      {mandates.data?.map((m) => (
        <Card key={m.id} className="p-4">
          <div className="flex items-start justify-between">
            <div>
              <p className="font-medium">{m.payee_name}</p>
              <p className="text-xs text-muted-foreground">{m.payee_vpa} · {m.note}</p>
            </div>
            <div className="text-right"><p className="font-semibold">{rupees(m.amount_paise)}</p><p className="text-xs text-muted-foreground">{m.frequency}</p></div>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
            <span><StatusBadge status={m.status} /> {m.runs} runs{m.last_status ? ` · last ${m.last_status.toLowerCase()}` : ""}</span>
            {m.status === "ACTIVE" && <span>Next {dateTime(m.next_run_at)}</span>}
          </div>
          {m.status !== "REVOKED" && (
            <div className="mt-3 flex gap-2">
              {m.status === "ACTIVE" ? <Button size="sm" variant="outline" onClick={() => act(m, "pause")}>Pause</Button> : <Button size="sm" variant="outline" onClick={() => act(m, "resume")}>Resume</Button>}
              <Button size="sm" variant="ghost" onClick={() => act(m, "revoke")}>Revoke</Button>
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}
