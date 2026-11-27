"use client";

import { MessageSquareText } from "lucide-react";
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
      if (ch.dev_otp) toast.info(`Demo OTP: ${ch.dev_otp}`, { description: "Also sent as an SMS to the demo phone." });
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
            <span className="flex h-11 shrink-0 items-center whitespace-nowrap rounded-xl border border-border bg-muted px-3 text-sm font-semibold">🇮🇳 +91</span>
            <Input id="mobile" inputMode="numeric" autoComplete="tel-national" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ""))} placeholder="98765 00001" />
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? "Sending…" : cta}</Button>
      </form>
    );
  }
  return (
    <form onSubmit={verify} className="space-y-3">
      <p className="text-sm text-muted-foreground">
        OTP sent by SMS to +91 {mobile}.{challenge.dev_otp && <> Demo code: <span className="font-mono font-semibold text-foreground">{challenge.dev_otp}</span></>}
      </p>
      <DemoPhoneLink mobile={mobile} />
      <div className="space-y-1.5">
        <Label htmlFor="otp">One-time password</Label>
        <Input id="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="h-14 text-center font-mono text-2xl font-bold tracking-[0.5em]" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" size="lg" className="w-full" disabled={busy || otp.length < 4}>{busy ? "Verifying…" : "Verify and continue"}</Button>
      <button type="button" className="w-full text-sm text-muted-foreground hover:underline" onClick={() => { setChallenge(null); setOtp(""); }}>
        Change number
      </button>
    </form>
  );
}

/** Opens the simulated SMS inbox for this number in a new tab. */
export function DemoPhoneLink({ mobile, className }: { mobile?: string; className?: string }) {
  return (
    <a
      href={`/phone${mobile ? `?mobile=${encodeURIComponent(mobile)}` : ""}`}
      target="_blank"
      rel="noopener"
      className={className ?? "flex items-center gap-2 rounded-xl border border-primary/25 bg-primary/5 px-3 py-2 text-sm font-semibold text-primary transition hover:bg-primary/10"}
    >
      <MessageSquareText className="h-4 w-4" aria-hidden /> See the SMS on the demo phone
    </a>
  );
}
