"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { BackHeader } from "@/components/app/app-shell";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { ApiError, post, psp } from "@/lib/api";
import { VPA_RE, toPaise } from "@/lib/format";

export default function RequestMoney() {
  const router = useRouter();
  const [vpa, setVpa] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [expiry, setExpiry] = useState("30");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const paise = toPaise(amount);
    if (!VPA_RE.test(vpa.trim().toLowerCase())) return setError("Enter a valid UPI ID");
    if (!paise) return setError("Enter a valid amount");
    setBusy(true);
    try {
      await psp("/collect", post({ payer_vpa: vpa.trim().toLowerCase(), amount: (paise / 100).toFixed(2), note: note || null, expiry_minutes: Number(expiry) }));
      toast.success("Request sent");
      router.push("/app/requests");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not send request");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <BackHeader title="Request money" />
      <div className="space-y-1.5"><Label htmlFor="req-vpa">Request from (UPI ID)</Label><Input id="req-vpa" value={vpa} onChange={(e) => setVpa(e.target.value)} placeholder="friend@paynova" autoCapitalize="none" /></div>
      <div className="space-y-1.5"><Label htmlFor="req-amount">Amount (₹)</Label><Input id="req-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /></div>
      <div className="space-y-1.5"><Label htmlFor="req-note">Note</Label><Input id="req-note" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="space-y-1.5">
        <Label htmlFor="req-expiry">Expires in</Label>
        <Select id="req-expiry" value={expiry} onChange={(e) => setExpiry(e.target.value)}>
          <option value="30">30 minutes</option><option value="1440">1 day</option><option value="10080">7 days</option>
        </Select>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy}>{busy ? "Sending…" : "Send request"}</Button>
    </form>
  );
}
