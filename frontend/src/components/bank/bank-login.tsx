"use client";

import { ArrowLeft, Eye, KeyRound, Lock, MonitorSmartphone, ShieldCheck, Smartphone } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DemoPhoneLink } from "@/components/app/otp-login";
import { FadeIn } from "@/components/motion/transitions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError, post, publicApi } from "@/lib/api";
import { useSessions, type TokenPair } from "@/lib/session-store";
import type { OtpChallenge } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BankEmblem, BankMotif, flavorFor } from "./bank-ui";

const TIPS = [
  { icon: KeyRound, text: "We never ask for your password or OTP by phone, SMS or email." },
  { icon: Eye, text: "Check the address bar before you sign in. Bookmark this page." },
  { icon: MonitorSmartphone, text: "Always log out on shared or public devices." },
];

/** Two-step net-banking sign in: customer ID + password, then a (simulated) OTP. */
export function BankLogin({
  code,
  bankName,
  theme = "",
  tagline,
  onDone,
}: {
  code: string;
  bankName: string;
  theme?: string;
  tagline?: string;
  onDone?: () => void;
}) {
  const setSession = useSessions((s) => s.setSession);
  const [customerId, setCustomerId] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flavor = flavorFor(theme);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const ch = await publicApi<OtpChallenge>(
        `/api/bank/${code}/auth/login`,
        post({ customer_id: customerId.trim(), password }),
      );
      setChallenge(ch);
      if (ch.dev_otp) toast.info(`Demo OTP: ${ch.dev_otp}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in");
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
      const tokens = await publicApi<TokenPair>(
        `/api/bank/${code}/auth/verify`,
        post({ challenge_id: challenge.challenge_id, otp: otp.trim() }),
      );
      setSession(`bank:${code}`, tokens);
      setPassword("");
      onDone?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  };

  const step = challenge ? 2 : 1;

  return (
    <div className="mx-auto grid w-full max-w-5xl overflow-hidden rounded-3xl border border-border/70 bg-card shadow-[var(--shadow-lift)] dark:shadow-none lg:grid-cols-[1.05fr_1fr]">
      <aside className="bg-hero relative isolate flex flex-col justify-between gap-8 overflow-hidden p-6 text-white sm:p-8 lg:min-h-[560px] lg:p-10">
        <BankMotif theme={theme} className="-right-16 -top-10 -z-10 h-80 w-80 lg:h-[26rem] lg:w-[26rem]" />
        <div className="flex items-center gap-3">
          <BankEmblem theme={theme} onDark className="h-11 w-11" />
          <div className="leading-tight">
            <p className="text-lg font-bold tracking-tight">{bankName}</p>
            <p className="text-xs text-white/75">{tagline ?? flavor.motto}</p>
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[color:var(--brand-2)]">{flavor.motto}</p>
          <p className="mt-2 max-w-sm text-2xl font-bold leading-snug tracking-tight sm:text-3xl">Net-banking, made for the way you move money.</p>
          <p className="mt-3 hidden max-w-sm text-sm text-white/80 sm:block">{flavor.promise}</p>

          <div aria-hidden className="animate-float mt-8 hidden max-w-xs rounded-2xl border border-white/25 bg-white/10 p-4 shadow-2xl backdrop-blur-md sm:block">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-widest text-white/70">
              <span>{code} · Savings</span>
              <span className="h-6 w-9 rounded-md bg-gradient-to-br from-[#f7e7a1] to-[#c9a43a] opacity-90" />
            </div>
            <p className="mt-6 font-mono text-base tracking-[0.2em]">•••• •••• 0001</p>
            <p className="mt-1 text-[11px] text-white/70">Demo card · simulated money</p>
          </div>
        </div>

        <ul className="hidden flex-col gap-2.5 text-sm text-white/90 lg:flex" aria-label="Security tips">
          {TIPS.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white/15">
                <Icon className="h-3.5 w-3.5" aria-hidden />
              </span>
              {text}
            </li>
          ))}
        </ul>
      </aside>

      <section className="flex flex-col justify-center p-6 sm:p-10">
        <ol className="mb-6 flex items-center gap-2 text-xs font-semibold" aria-label="Sign-in steps">
          {["Credentials", "Verify OTP"].map((label, i) => {
            const n = i + 1;
            const state = n < step ? "done" : n === step ? "current" : "todo";
            return (
              <li key={label} className="flex items-center gap-2" aria-current={state === "current" ? "step" : undefined}>
                {i > 0 && <span aria-hidden className={cn("h-px w-8", step > 1 ? "bg-primary" : "bg-border")} />}
                <span
                  aria-hidden
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded-full text-[11px]",
                    state === "todo" ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground",
                  )}
                >
                  {n}
                </span>
                <span className={state === "todo" ? "text-muted-foreground" : "text-foreground"}>{label}</span>
              </li>
            );
          })}
        </ol>

        {!challenge ? (
          <FadeIn key="creds">
            <h1 className="text-2xl font-bold tracking-tight">Sign in to {bankName} net-banking</h1>
            <p className="mt-1 text-sm text-muted-foreground">Simulated bank — use the demo credentials. No real money.</p>
            <form onSubmit={start} className="mt-6 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bank-customer-id">Customer ID</Label>
                <Input
                  id="bank-customer-id"
                  autoComplete="username"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  placeholder={`${code}100001`}
                  className="font-mono tracking-wide"
                  required
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bank-password">Password</Label>
                <Input
                  id="bank-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              {error && (
                <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              )}
              <Button type="submit" size="lg" disabled={busy}>
                <Lock className="h-4 w-4" aria-hidden />
                {busy ? "Checking…" : "Continue"}
              </Button>
              <p className="rounded-xl border border-dashed border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                Demo: <span className="font-mono text-foreground">{code}100001</span> / <span className="font-mono text-foreground">Demo@1234</span>
              </p>
            </form>
          </FadeIn>
        ) : (
          <FadeIn key="otp">
            <span aria-hidden className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Smartphone className="h-6 w-6" />
            </span>
            <h1 className="mt-4 text-2xl font-bold tracking-tight">Verify it&apos;s you</h1>
            <form onSubmit={verify} className="mt-2 flex flex-col gap-4">
              <p className="text-sm text-muted-foreground">
                Enter the one-time password sent to {challenge.mobile_hint ?? "your registered mobile"}.
              </p>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bank-otp">OTP</Label>
                <Input
                  id="bank-otp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  maxLength={8}
                  className="h-14 text-center font-mono text-2xl tracking-[0.5em]"
                  autoFocus
                  required
                />
              </div>
              {challenge.dev_otp && (
                <p className="flex items-center justify-between gap-2 rounded-xl bg-accent px-3 py-2 text-xs text-accent-foreground">
                  <span>Demo OTP:</span> <span className="font-mono text-sm font-bold tracking-widest">{challenge.dev_otp}</span>
                </p>
              )}
              {error && (
                <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              )}
              <DemoPhoneLink />
              <Button type="submit" size="lg" disabled={busy}>
                <ShieldCheck className="h-4 w-4" aria-hidden />
                {busy ? "Verifying…" : "Verify & sign in"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setChallenge(null)}>
                <ArrowLeft className="h-4 w-4" aria-hidden /> Back
              </Button>
            </form>
          </FadeIn>
        )}

        <p className="mt-6 flex items-start gap-2 text-xs text-muted-foreground lg:hidden">
          <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {TIPS[0]!.text}
        </p>
      </section>
    </div>
  );
}
