"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, Building2, Eye, Landmark, Phone, QrCode, Repeat, ScanLine, Sparkles, Split, Wallet } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { TxnRow } from "@/components/app/txn-row";
import { PinPad } from "@/components/pin-pad";
import { Card } from "@/components/ui/card";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { ApiError, post, psp } from "@/lib/api";
import { rupees } from "@/lib/format";
import { useCollects, useMe } from "@/lib/psp-hooks";
import type { Txn } from "@/lib/types";

const actions = [
  { href: "/app/scan", label: "Scan QR", icon: ScanLine },
  { href: "/app/pay?mode=vpa", label: "Pay UPI ID", icon: Repeat },
  { href: "/app/pay?mode=mobile", label: "Pay mobile", icon: Phone },
  { href: "/app/pay?mode=account", label: "Bank transfer", icon: Building2 },
  { href: "/app/request", label: "Request", icon: ArrowDownLeft },
  { href: "/app/qr", label: "My QR", icon: QrCode },
  { href: "/app/split", label: "Split bill", icon: Split },
  { href: "/app/autopay", label: "AutoPay", icon: Landmark },
];

export default function Home() {
  const me = useMe();
  const collects = useCollects();
  const recent = useQuery({ queryKey: ["txns", "recent"], queryFn: () => psp<{ items: Txn[] }>("/transactions?limit=5") });
  const insight = useQuery({ queryKey: ["insight-summary"], queryFn: () => psp<{ answer: string }>("/insights/summary") });
  const [checking, setChecking] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const primary = me.data?.linked_accounts.find((l) => l.is_primary) ?? me.data?.linked_accounts[0];
  const pending = collects.data?.incoming.filter((c) => c.status === "PENDING") ?? [];

  const checkBalance = async (pin: string) => {
    if (!primary) return;
    try {
      const r = await psp<{ balance_paise: number }>(`/linked-accounts/${primary.id}/balance`, post({ pin }));
      setBalance(r.balance_paise);
      setChecking(false);
      setPinError(null);
    } catch (err) {
      setPinError(err instanceof ApiError ? err.message : "Could not fetch balance");
    }
  };

  if (me.isLoading) return <Skeleton className="h-40" />;
  if (!me.data) return null;
  return (
    <div className="space-y-5">
      <section className="rounded-2xl bg-gradient-to-br from-brand to-[color-mix(in_oklab,var(--brand),black_25%)] p-5 text-white shadow-lg">
        <p className="text-sm opacity-80">Hello,</p>
        <p className="text-xl font-semibold">{me.data.full_name}</p>
        <p className="mt-1 font-mono text-sm opacity-90" data-testid="my-vpa">{me.data.vpas.find((v) => v.is_primary)?.handle}</p>
        <div className="mt-4 flex items-end justify-between gap-2">
          <div>
            <p className="text-xs opacity-80">{primary ? `${primary.account.bank_name} ${primary.account.masked_number}` : "No bank linked"}</p>
            {balance !== null ? (
              <p className="text-2xl font-bold" data-testid="balance">{rupees(balance)}</p>
            ) : (
              primary?.pin_set && (
                <button type="button" onClick={() => setChecking(true)} className="mt-1 inline-flex items-center gap-1 rounded-full bg-white/20 px-3 py-1 text-sm hover:bg-white/30">
                  <Eye className="h-4 w-4" /> Check balance
                </button>
              )
            )}
          </div>
          <Link href="/app/wallet" className="rounded-xl bg-white/15 px-3 py-2 text-right text-xs hover:bg-white/25">
            <span className="flex items-center gap-1 opacity-80"><Wallet className="h-3.5 w-3.5" /> PayNova Balance</span>
            <span className="text-base font-semibold">{rupees(me.data.wallet.balance_paise)}</span>
          </Link>
        </div>
      </section>

      {checking && (
        <Card className="p-4">
          <PinPad title="Enter UPI PIN to check balance" subtitle={primary?.account.bank_name} error={pinError} onSubmit={checkBalance} onCancel={() => { setChecking(false); setPinError(null); }} />
        </Card>
      )}

      {me.data.linked_accounts.length === 0 && (
        <Link href="/app/link" className="block rounded-xl border border-dashed border-primary bg-primary/5 p-4 text-sm">
          <span className="font-semibold text-primary">Link a bank account</span> to start paying with UPI.
        </Link>
      )}

      {pending.length > 0 && (
        <Link href="/app/requests" className="flex items-center justify-between rounded-xl bg-accent p-4 text-accent-foreground">
          <span className="text-sm font-medium">{pending.length} payment request{pending.length > 1 ? "s" : ""} waiting</span>
          <span className="text-sm underline">Review</span>
        </Link>
      )}

      <nav aria-label="Quick actions" className="grid grid-cols-4 gap-3">
        {actions.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} className="flex flex-col items-center gap-1.5 text-center text-xs">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon className="h-5 w-5" aria-hidden /></span>
            {label}
          </Link>
        ))}
      </nav>

      {insight.data && (
        <Link href="/app/insights" className="flex gap-3 rounded-xl border border-border bg-card p-4 text-sm hover:border-primary">
          <Sparkles className="h-5 w-5 shrink-0 text-brand-2" aria-hidden />
          <span><span className="font-medium">Spend insight: </span>{insight.data.answer}</span>
        </Link>
      )}

      <section>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="font-semibold">Recent activity</h2>
          <Link href="/app/history" className="text-sm text-primary">See all</Link>
        </div>
        {recent.isLoading && <Skeleton className="h-24" />}
        {recent.data?.items.length === 0 && <EmptyState title="No payments yet" description="Your transactions will show up here." />}
        <div className="divide-y divide-border">{recent.data?.items.map((t) => <TxnRow key={t.id} t={t} />)}</div>
      </section>
    </div>
  );
}
