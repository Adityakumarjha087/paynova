"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Info, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { DemoBanner, Logo } from "@/components/brand";
import { PhoneInbox } from "@/components/sms/phone-inbox";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import { MOBILE_RE } from "@/lib/format";
import { useMe } from "@/lib/psp-hooks";
import { useSession } from "@/lib/session-store";
import { fetchInbox } from "@/lib/sms";

function PhoneInner() {
  const params = useSearchParams();
  const session = useSession("psp");
  const me = useMe();
  const [mobile, setMobile] = useState(params.get("mobile") ?? "");
  const [active, setActive] = useState(MOBILE_RE.test(params.get("mobile") ?? "") ? params.get("mobile")! : "");

  // Signed in to the PayNova app? Default to your own number and full inbox.
  useEffect(() => {
    if (!active && me.data?.mobile) {
      setMobile(me.data.mobile);
      setActive(me.data.mobile);
    }
  }, [me.data?.mobile, active]);

  const own = !!session && !!me.data && me.data.mobile === active;
  const inbox = useQuery({
    queryKey: ["sms", "phone", active, own],
    queryFn: () => fetchInbox({ mobile: active, authed: own }),
    enabled: MOBILE_RE.test(active),
    refetchInterval: 4_000,
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (MOBILE_RE.test(mobile)) setActive(mobile);
  };

  const scope = inbox.data?.scope;
  return (
    <div className="bg-mesh min-h-screen">
      <DemoBanner />
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
        <Link href="/" aria-label="PayNova home"><Logo className="text-lg" /></Link>
        <ThemeToggle />
      </header>
      <main className="mx-auto grid max-w-5xl gap-10 px-4 pb-16 lg:grid-cols-[1fr_360px] lg:items-start">
        <section className="space-y-5 pt-2 lg:pt-10">
          <Link href="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden /> All demos</Link>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            The <span className="text-gradient">demo phone</span>
          </h1>
          <p className="max-w-lg text-muted-foreground">
            Every OTP, bank alert and checkout receipt PayNova sends lands in this simulated SMS inbox. Enter a demo mobile number to
            see its messages, the way they would arrive on a real handset.
          </p>
          <form onSubmit={submit} className="flex max-w-md items-end gap-2">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="phone-mobile">Mobile number</Label>
              <Input id="phone-mobile" inputMode="numeric" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ""))} placeholder="9876500001" />
            </div>
            <Button type="submit" disabled={!MOBILE_RE.test(mobile)}>Open inbox</Button>
          </form>
          <div className="flex max-w-lg gap-3 rounded-2xl border border-border bg-card p-4 text-sm shadow-[var(--shadow-soft)]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            <div className="space-y-1 text-muted-foreground">
              {scope === "own" ? (
                <p><span className="font-semibold text-foreground">Your inbox.</span> You are signed in to the PayNova app as this number, so every message is shown: OTPs, debit/credit alerts, requests and receipts.</p>
              ) : (
                <p><span className="font-semibold text-foreground">Demo OTPs only.</span> Without signing in, the demo phone shows only one-time passwords (which are the fixed demo code 123456). Bank alerts are private — sign in to the <Link className="text-primary underline" href="/app">PayNova app</Link> as this number to see them.</p>
              )}
              <p>Messages are simulated by default. With Twilio keys configured the same texts are also sent as real SMS.</p>
            </div>
          </div>
          {inbox.error && <p role="alert" className="text-sm text-destructive">{inbox.error instanceof ApiError ? inbox.error.message : "Could not load messages"}</p>}
        </section>
        <section aria-label="Demo phone" className="lg:sticky lg:top-6">
          <PhoneInbox
            items={inbox.data?.items ?? []}
            loading={inbox.isLoading && inbox.fetchStatus !== "idle"}
            mobile={active || undefined}
            footer={
              <button type="button" onClick={() => void inbox.refetch()} className="inline-flex items-center gap-1 hover:underline">
                <RefreshCw className="h-3 w-3" aria-hidden /> Refresh · simulated SMS
              </button>
            }
          />
        </section>
      </main>
    </div>
  );
}

export default function PhonePage() {
  return (
    <Suspense>
      <PhoneInner />
    </Suspense>
  );
}
