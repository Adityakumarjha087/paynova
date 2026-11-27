"use client";

import { useState } from "react";
import { Logo } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="flex min-h-[70vh] items-center justify-center px-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <Logo />
          <CardTitle className="mt-3">Merchant console</CardTitle>
          <CardDescription>Sign in with your PayNova merchant mobile number.</CardDescription>
        </CardHeader>
        <CardContent>
          {!challenge ? (
            <form
              className="space-y-3"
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
              <Button type="submit" className="w-full" disabled={busy}>
                Send OTP
              </Button>
              <p className="text-xs text-muted-foreground">Demo Store merchant: 6000000002</p>
            </form>
          ) : (
            <form
              className="space-y-3"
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
                {challenge.dev_otp && <p className="text-xs text-muted-foreground">Demo OTP: {challenge.dev_otp}</p>}
              </div>
              <Button type="submit" className="w-full" disabled={busy || otp.length < 4}>
                Verify and sign in
              </Button>
              <button type="button" className="w-full text-xs text-muted-foreground underline" onClick={() => setChallenge(null)}>
                Change number
              </button>
            </form>
          )}
          {error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {error}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
