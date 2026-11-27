"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { ApiError, post, publicApi } from "@/lib/api";
import { useSessions, type TokenPair } from "@/lib/session-store";
import type { OtpChallenge } from "@/lib/types";

/** Two-step net-banking sign in: customer ID + password, then a (simulated) OTP. */
export function BankLogin({ code, bankName, onDone }: { code: string; bankName: string; onDone?: () => void }) {
  const setSession = useSessions((s) => s.setSession);
  const [customerId, setCustomerId] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <Card className="mx-auto w-full max-w-md">
      <CardHeader>
        <CardTitle>Sign in to {bankName} net-banking</CardTitle>
        <CardDescription>Simulated bank — use the demo credentials. No real money.</CardDescription>
      </CardHeader>
      <CardContent>
        {!challenge ? (
          <form onSubmit={start} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bank-customer-id">Customer ID</Label>
              <Input
                id="bank-customer-id"
                autoComplete="username"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                placeholder={`${code}100001`}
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
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" disabled={busy}>
              {busy ? "Checking…" : "Continue"}
            </Button>
            <p className="text-xs text-muted-foreground">Demo: {code}100001 / Demo@1234</p>
          </form>
        ) : (
          <form onSubmit={verify} className="flex flex-col gap-3">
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
                required
              />
            </div>
            {challenge.dev_otp && (
              <p className="rounded-md bg-accent px-2 py-1 text-xs text-accent-foreground">
                Demo OTP: <span className="font-mono">{challenge.dev_otp}</span>
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" disabled={busy}>
              {busy ? "Verifying…" : "Verify & sign in"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setChallenge(null)}>
              Back
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
