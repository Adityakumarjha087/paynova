"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError, post, publicApi } from "@/lib/api";
import { MOBILE_RE } from "@/lib/format";
import { useSessions, type TokenPair } from "@/lib/session-store";
import type { OtpChallenge } from "@/lib/types";

/** Mobile number + OTP sign-in for the PayNova app (OTP is simulated and shown as a toast). */
export function OtpLogin({ onDone, cta = "Get OTP" }: { onDone: (r: { new_user: boolean }) => void; cta?: string }) {
  const [mobile, setMobile] = useState("");
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { setSession, ensureDeviceId } = useSessions.getState();

  const requestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!MOBILE_RE.test(mobile)) return setError("Enter a valid 10-digit mobile number");
    setBusy(true);
    try {
      const ch = await publicApi<OtpChallenge>("/api/psp/auth/otp", post({ mobile }));
      setChallenge(ch);
      if (ch.dev_otp) toast.info(`Demo OTP: ${ch.dev_otp}`, { description: "In production this would arrive by SMS." });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not send OTP");
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      const res = await publicApi<TokenPair & { new_user: boolean }>(
        "/api/psp/auth/verify",
        post({ mobile, challenge_id: challenge.challenge_id, otp, device_id: ensureDeviceId() }),
      );
      setSession("psp", res);
      onDone(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  };

  if (!challenge) {
    return (
      <form onSubmit={requestOtp} className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="mobile">Mobile number</Label>
          <div className="flex items-center gap-2">
            <span className="rounded-md border border-border bg-muted px-3 py-2 text-sm">+91</span>
            <Input id="mobile" inputMode="numeric" autoComplete="tel-national" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ""))} placeholder="98765 00001" />
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Sending…" : cta}</Button>
      </form>
    );
  }
  return (
    <form onSubmit={verify} className="space-y-3">
      <p className="text-sm text-muted-foreground">
        OTP sent to +91 {mobile}.{challenge.dev_otp && <> Demo code: <span className="font-mono font-semibold text-foreground">{challenge.dev_otp}</span></>}
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="otp">One-time password</Label>
        <Input id="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy || otp.length < 4}>{busy ? "Verifying…" : "Verify and continue"}</Button>
      <button type="button" className="w-full text-sm text-muted-foreground hover:underline" onClick={() => { setChallenge(null); setOtp(""); }}>
        Change number
      </button>
    </form>
  );
}
