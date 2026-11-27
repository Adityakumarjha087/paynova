"use client";

import { useState } from "react";
import { toast } from "sonner";
import { PinPad } from "@/components/pin-pad";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError, post, psp } from "@/lib/api";
import type { OtpChallenge } from "@/lib/types";

/**
 * Set or reset a UPI PIN like real UPI: debit card last 6 digits + expiry, an OTP to the
 * registered mobile, then the new PIN entered twice. Nothing PIN-related is kept after submit.
 */
export function SetPinFlow({ linkedId, bankName, onDone }: { linkedId: string; bankName: string; onDone: () => void }) {
  const [step, setStep] = useState<"card" | "pin" | "confirm">("card");
  const [last6, setLast6] = useState("");
  const [expiry, setExpiry] = useState("");
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [otp, setOtp] = useState("");
  const [first, setFirst] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sendOtp = async () => {
    setError(null);
    try {
      const ch = await psp<OtpChallenge>(`/linked-accounts/${linkedId}/pin/otp`, post());
      setChallenge(ch);
      if (ch.dev_otp) toast.info(`Demo OTP: ${ch.dev_otp}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not send OTP");
    }
  };

  const cardNext = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(last6)) return setError("Enter the last 6 digits of your debit card");
    if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(expiry)) return setError("Expiry must be MM/YY");
    if (!challenge || otp.length < 4) return setError("Enter the OTP sent to your mobile");
    setError(null);
    setStep("pin");
  };

  const finish = async (pin: string) => {
    if (step === "pin") {
      setFirst(pin);
      setStep("confirm");
      return;
    }
    if (pin !== first) {
      setFirst(null);
      setStep("pin");
      setError("PINs did not match. Try again.");
      return;
    }
    setBusy(true);
    try {
      await psp(`/linked-accounts/${linkedId}/pin`, post({ challenge_id: challenge!.challenge_id, otp, card_last6: last6, expiry, pin }));
      setFirst(null);
      toast.success("UPI PIN set");
      onDone();
    } catch (err) {
      setFirst(null);
      setStep("card");
      setChallenge(null);
      setOtp("");
      setError(err instanceof ApiError ? err.message : "Could not set PIN");
    } finally {
      setBusy(false);
    }
  };

  if (step !== "card") {
    return (
      <PinPad
        key={step}
        title={step === "pin" ? "Set a new UPI PIN" : "Confirm your UPI PIN"}
        subtitle={bankName}
        busy={busy}
        error={error}
        onSubmit={finish}
        onCancel={() => setStep("card")}
      />
    );
  }
  return (
    <form onSubmit={cardNext} className="space-y-3" aria-label="Debit card verification">
      <p className="text-sm text-muted-foreground">Verify your {bankName} debit card to set the UPI PIN.</p>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="card-last6">Card last 6 digits</Label>
          <Input id="card-last6" inputMode="numeric" maxLength={6} value={last6} onChange={(e) => setLast6(e.target.value.replace(/\D/g, ""))} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="card-expiry">Expiry (MM/YY)</Label>
          <Input id="card-expiry" maxLength={5} placeholder="12/30" value={expiry} onChange={(e) => {
            let v = e.target.value.replace(/[^\d]/g, "").slice(0, 4);
            if (v.length > 2) v = `${v.slice(0, 2)}/${v.slice(2)}`;
            setExpiry(v);
          }} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pin-otp">OTP</Label>
        <div className="flex gap-2">
          <Input id="pin-otp" inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} disabled={!challenge} />
          <Button type="button" variant="outline" onClick={sendOtp}>{challenge ? "Resend" : "Send OTP"}</Button>
        </div>
        {challenge?.dev_otp && <p className="text-xs text-muted-foreground">Demo OTP: {challenge.dev_otp}</p>}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full">Continue</Button>
    </form>
  );
}
