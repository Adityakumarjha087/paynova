"use client";

import { Code2, KeyRound, Smartphone, Webhook } from "lucide-react";
import { useState } from "react";
import { Logo } from "@/components/brand";
import { StepTransition } from "@/components/motion/transitions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { ApiError, post, publicApi } from "@/lib/api";
import { MOBILE_RE } from "@/lib/format";
import { useSessions, type TokenPair } from "@/lib/session-store";
import type { OtpChallenge } from "@/lib/types";

export function MerchantLogin() {
  const setSession = useSessions((s) => s.setSession);
  const ensureDeviceId = useSessions((s) => s.ensureDeviceId);
  const [mobile, setMobile] = useState("");
  const [otp, setOtp] = useState("");
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-[75vh] items-center justify-center px-4 py-8">
      <Card className="grid w-full max-w-4xl overflow-hidden md:grid-cols-[1.1fr_1fr]">
        <div className="bg-hero relative hidden flex-col justify-between gap-10 overflow-hidden p-8 text-white md:flex">
          <div aria-hidden className="bg-dots absolute inset-0 opacity-25" />
          <div aria-hidden className="animate-float absolute -bottom-20 -right-10 h-64 w-64 rounded-full bg-white/10 blur-2xl" />
          <div className="relative">
            <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">PayNova Checkout · Sandbox</span>
            <p className="mt-5 text-3xl font-bold leading-tight tracking-tight">Accept payments<br />in minutes.</p>
            <p className="mt-3 max-w-xs text-sm text-white/80">Orders, payments, refunds, settlements and signed webhooks for your store.</p>
          </div>
          <ul className="relative space-y-3 text-sm text-white/90">
            {([
              [KeyRound, "Generate sandbox API keys"],
              [Webhook, "Signed webhooks with retries"],
              [Code2, "REST API with HTTP Basic auth"],
            ] as const).map(([Icon, text]) => (
              <li key={text} className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 ring-1 ring-white/20">
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>
        <div className="p-6 sm:p-8">
          <Logo />
          <h1 className="mt-5 text-xl font-bold tracking-tight">Merchant console</h1>
          <p className="mt-1 text-sm text-muted-foreground">Sign in with your PayNova merchant mobile number.</p>
          <ol aria-label="Sign-in steps" className="mt-5 flex items-center gap-2 text-xs font-semibold">
            <li className={challenge ? "text-muted-foreground" : "text-primary"}>
              <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground">1</span>
              Mobile
            </li>
            <li aria-hidden className="h-px flex-1 bg-border" />
            <li className={challenge ? "text-primary" : "text-muted-foreground"}>
              <span className={`mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${challenge ? "bg-primary text-primary-foreground" : "bg-muted"}`}>2</span>
              Verify OTP
            </li>
          </ol>
          <div className="mt-5">
            <StepTransition step={challenge ? "otp" : "mobile"}>
              {!challenge ? (
                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!MOBILE_RE.test(mobile)) return setError("Enter a valid 10-digit mobile number");
                    void run(async () => {
                      setChallenge(await publicApi<OtpChallenge>("/api/psp/auth/otp", post({ mobile })));
                    });
                  }}
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="merchant-mobile">Mobile number</Label>
                    <Input
                      id="merchant-mobile"
                      inputMode="numeric"
                      maxLength={10}
                      placeholder="6000000002"
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value.replace(/\D/g, ""))}
                    />
                  </div>
                  <Button type="submit" size="lg" className="w-full" disabled={busy}>
                    Send OTP
                  </Button>
                  <p className="flex items-center gap-1.5 rounded-xl border border-dashed border-border bg-muted/50 p-3 text-xs text-muted-foreground">
                    <Smartphone className="h-3.5 w-3.5" aria-hidden /> Demo Store merchant: <span className="font-mono font-semibold text-foreground">6000000002</span>
                  </p>
                </form>
              ) : (
                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      const tokens = await publicApi<TokenPair>(
                        "/api/psp/auth/verify",
                        post({ mobile, challenge_id: challenge.challenge_id, otp, device_id: ensureDeviceId() }),
                      );
                      setSession("psp", tokens);
                    });
                  }}
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="merchant-otp">OTP</Label>
                    <Input
                      id="merchant-otp"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                    />
                    {challenge.dev_otp && <p className="w-fit rounded-lg bg-accent px-2 py-1 text-xs font-semibold text-accent-foreground">Demo OTP: {challenge.dev_otp}</p>}
                  </div>
                  <Button type="submit" size="lg" className="w-full" disabled={busy || otp.length < 4}>
                    Verify and sign in
                  </Button>
                  <button type="button" className="w-full rounded-lg py-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" onClick={() => setChallenge(null)}>
                    Change number
                  </button>
                </form>
              )}
            </StepTransition>
            {error && (
              <p role="alert" className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
