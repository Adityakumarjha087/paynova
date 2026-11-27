"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { SetPinFlow } from "@/components/app/set-pin-flow";
import { PinPad } from "@/components/pin-pad";
import { StatusBadge } from "@/components/status-badge";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/input";
import { ApiError, del, logout, post, psp } from "@/lib/api";
import { rupees } from "@/lib/format";
import { Avatar } from "@/components/ui/avatar";
import { useLimits, useMe } from "@/lib/psp-hooks";
import type { Dispute, LinkedAccount } from "@/lib/types";

export default function Profile() {
  const qc = useQueryClient();
  const router = useRouter();
  const me = useMe();
  const limits = useLimits();
  const blocked = useQuery({ queryKey: ["blocked"], queryFn: () => psp<string[]>("/blocked") });
  const disputes = useQuery({ queryKey: ["disputes"], queryFn: () => psp<Dispute[]>("/disputes") });
  const [newHandle, setNewHandle] = useState("");
  const [blockVpa, setBlockVpa] = useState("");
  const [pinAction, setPinAction] = useState<{ la: LinkedAccount; kind: "change" | "reset" } | null>(null);
  const [oldPin, setOldPin] = useState<string | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["me"] });
    void qc.invalidateQueries({ queryKey: ["blocked"] });
  };
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Something went wrong");
    }
  };

  if (!me.data) return null;
  const m = me.data;

  if (pinAction?.kind === "reset") {
    return <SetPinFlow linkedId={pinAction.la.id} bankName={`${pinAction.la.account.bank_name} ${pinAction.la.account.masked_number}`} onDone={() => { setPinAction(null); refresh(); }} />;
  }
  if (pinAction?.kind === "change") {
    return (
      <PinPad
        key={oldPin ? "new" : "old"}
        title={oldPin ? "Enter new UPI PIN" : "Enter current UPI PIN"}
        subtitle={pinAction.la.account.bank_name}
        error={pinError}
        onCancel={() => { setPinAction(null); setOldPin(null); }}
        onSubmit={async (pin) => {
          if (!oldPin) return setOldPin(pin);
          try {
            await psp(`/linked-accounts/${pinAction.la.id}/pin/change`, post({ old_pin: oldPin, new_pin: pin }));
            toast.success("UPI PIN changed");
            setPinAction(null);
          } catch (err) {
            setPinError(err instanceof ApiError ? err.message : "Could not change PIN");
          } finally {
            setOldPin(null);
          }
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Avatar name={m.full_name} seed={m.vpas.find((v) => v.is_primary)?.handle} size="xl" />
        <div>
          <h1 className="text-lg font-semibold">{m.full_name}</h1>
          <p className="text-sm text-muted-foreground">+91 {m.mobile}</p>
        </div>
        <div className="ml-auto"><ThemeToggle /></div>
      </div>

      {m.is_merchant && (
        <Link href="/merchant" className="flex items-center gap-2 rounded-xl border border-border bg-card p-3 text-sm font-medium hover:border-primary"><Store className="h-4 w-4 text-primary" /> Open merchant console</Link>
      )}

      <Card>
        <CardHeader><CardTitle>UPI IDs</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {m.vpas.map((v) => (
            <div key={v.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm">
              <span className="min-w-0 break-all font-mono">{v.handle} {v.is_primary && <StatusBadge status="active" />}{v.status !== "active" && <StatusBadge status={v.status} />}</span>
              <span className="flex shrink-0 gap-1">
                {!v.is_primary && <Button size="sm" variant="ghost" onClick={() => run(() => psp(`/vpas/${v.id}/primary`, post()), "Primary UPI ID updated")}>Make primary</Button>}
                {!v.is_primary && <Button size="sm" variant="ghost" onClick={() => run(() => psp(`/vpas/${v.id}/status?active=${v.status !== "active"}`, post()), "Updated")}>{v.status === "active" ? "Disable" : "Enable"}</Button>}
              </span>
            </div>
          ))}
          <form className="flex gap-2 pt-2" onSubmit={(e) => { e.preventDefault(); void run(() => psp("/vpas", post({ handle: newHandle })), "UPI ID created").then(() => setNewHandle("")); }}>
            <Label htmlFor="new-handle" className="sr-only">New UPI ID</Label>
            <Input id="new-handle" value={newHandle} onChange={(e) => setNewHandle(e.target.value.toLowerCase())} placeholder="new handle" />
            <Button type="submit" variant="outline">Add</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between"><CardTitle>Bank accounts</CardTitle><Link href="/app/link" className="text-sm text-primary">+ Link</Link></CardHeader>
        <CardContent className="space-y-3">
          {m.linked_accounts.map((la) => (
            <div key={la.id} className="rounded-lg border border-border p-3 text-sm">
              <p className="font-medium">{la.account.bank_name} {la.account.masked_number} {la.is_primary && <StatusBadge status="active" />}</p>
              <p className="text-xs text-muted-foreground">{la.account.ifsc} · {la.pin_set ? "UPI PIN set" : "UPI PIN not set"}{la.pin_locked_until ? " · PIN locked" : ""}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {!la.is_primary && <Button size="sm" variant="outline" onClick={() => run(() => psp(`/linked-accounts/${la.id}/primary`, post()), "Primary account updated")}>Make primary</Button>}
                {la.pin_set && <Button size="sm" variant="outline" onClick={() => { setPinError(null); setPinAction({ la, kind: "change" }); }}>Change PIN</Button>}
                <Button size="sm" variant="outline" onClick={() => setPinAction({ la, kind: "reset" })}>{la.pin_set ? "Forgot PIN" : "Set PIN"}</Button>
                <Button size="sm" variant="ghost" onClick={() => confirm("Remove this bank account from PayNova?") && run(() => psp(`/linked-accounts/${la.id}`, del), "Account removed")}>Remove</Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {limits.data && (
        <Card>
          <CardHeader><CardTitle>Limits & safety</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="flex justify-between"><span>Used today</span><span>{rupees(limits.data.daily_used_paise)} / {rupees(limits.data.daily_limit_paise)}</span></p>
            <Progress value={Math.min(100, (limits.data.daily_used_paise / limits.data.daily_limit_paise) * 100)} label="Daily limit used" />
            <p className="flex justify-between"><span>Payments today</span><span>{limits.data.daily_txn_count} / {limits.data.daily_txn_count_limit}</span></p>
            <p className="flex justify-between"><span>Per payment</span><span>{rupees(limits.data.per_txn_limit_paise)}</span></p>
            {limits.data.new_device_cooling_until && (
              <p className="rounded-md bg-warning/10 p-2 text-warning">New device: limit {rupees(limits.data.new_device_limit_paise)} until {new Date(limits.data.new_device_cooling_until).toLocaleString("en-IN")}</p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Blocked UPI IDs</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {blocked.data?.length === 0 && <p className="text-muted-foreground">Nobody blocked.</p>}
          {blocked.data?.map((v) => (
            <div key={v} className="flex items-center justify-between"><span className="font-mono">{v}</span><Button size="sm" variant="ghost" onClick={() => run(() => psp(`/blocked/${encodeURIComponent(v)}`, del), "Unblocked")}>Unblock</Button></div>
          ))}
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => psp("/blocked", post({ vpa: blockVpa.trim().toLowerCase() })), "Blocked").then(() => setBlockVpa("")); }}>
            <Label htmlFor="block-vpa" className="sr-only">UPI ID to block</Label>
            <Input id="block-vpa" value={blockVpa} onChange={(e) => setBlockVpa(e.target.value)} placeholder="spam@paynova" />
            <Button type="submit" variant="outline">Block</Button>
          </form>
        </CardContent>
      </Card>

      {!!disputes.data?.length && (
        <Card>
          <CardHeader><CardTitle>My complaints</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {disputes.data.map((d) => (
              <Link key={d.id} href={`/app/txn/${d.txn_id}`} className="flex items-center justify-between rounded-md p-1 hover:bg-muted">
                <span>{d.txn?.payee_name} · {rupees(d.txn?.amount_paise)}</span><StatusBadge status={d.status} />
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      <Button variant="outline" className="w-full" onClick={async () => { await logout("psp"); qc.clear(); router.replace("/app/login"); }}>
        <LogOut className="h-4 w-4" /> Sign out
      </Button>
    </div>
  );
}
