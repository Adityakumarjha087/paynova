"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, AtSign, Building2, ChevronRight, Copy, Eye, EyeOff, MessageSquareText, Phone, QrCode, Repeat, ScanLine, Sparkles, Split, Wallet } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { TxnRow } from "@/components/app/txn-row";
import { PinPad } from "@/components/pin-pad";
import { CountUp } from "@/components/motion/payment-anim";
import { StaggerItem, StaggerList } from "@/components/motion/transitions";
import { Avatar } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { ApiError, post, psp } from "@/lib/api";
import { rupees } from "@/lib/format";
import { useCollects, useMe } from "@/lib/psp-hooks";
import type { Txn } from "@/lib/types";

const actions = [
  { href: "/app/pay?mode=vpa", label: "Pay UPI ID", icon: AtSign, tone: "from-teal-500 to-emerald-600" },
  { href: "/app/pay?mode=mobile", label: "Pay mobile", icon: Phone, tone: "from-sky-500 to-blue-600" },
  { href: "/app/scan", label: "Scan QR", icon: ScanLine, tone: "from-amber-400 to-orange-500" },
  { href: "/app/pay?mode=account", label: "Bank transfer", icon: Building2, tone: "from-violet-500 to-indigo-600" },
  { href: "/app/request", label: "Request", icon: ArrowDownLeft, tone: "from-pink-500 to-rose-600" },
  { href: "/app/qr", label: "My QR", icon: QrCode, tone: "from-cyan-500 to-teal-600" },
  { href: "/app/split", label: "Split bill", icon: Split, tone: "from-lime-500 to-green-600" },
  { href: "/app/autopay", label: "AutoPay", icon: Repeat, tone: "from-fuchsia-500 to-purple-600" },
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

  const recentPayees = useMemo(() => {
    const seen = new Map<string, { name: string; vpa: string }>();
    for (const t of recent.data?.items ?? []) {
      const credit = t.direction === "credit";
      const vpa = credit ? t.payer_vpa : t.payee_vpa;
      const name = credit ? t.payer_name : t.payee_name;
      if (vpa && name && !seen.has(vpa)) seen.set(vpa, { name, vpa });
    }
    return [...seen.values()].slice(0, 5);
  }, [recent.data]);

  if (me.isLoading)
    return (
      <div className="space-y-5" aria-busy="true">
        <Skeleton className="h-52 rounded-3xl" />
        <div className="grid grid-cols-4 gap-3">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
        <Skeleton className="h-32" />
      </div>
    );
  if (!me.data) return null;
  const vpa = me.data.vpas.find((v) => v.is_primary)?.handle;
  const firstName = me.data.full_name?.split(" ")[0] ?? "there";
  return (
    <div className="space-y-6">
      <section className="bg-hero relative overflow-hidden rounded-[1.75rem] p-5 text-white shadow-[0_24px_50px_-20px_rgb(11_110_98/0.7)]">
        <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none absolute -right-10 -top-12 h-48 w-48 opacity-20">
          <path d="M100 10c4.5 28 17 40.5 45 45-28 4.5-40.5 17-45 45-4.5-28-17-40.5-45-45 28-4.5 40.5-17 45-45Z" fill="#ffd27a" />
          <circle cx="100" cy="100" r="88" fill="none" stroke="#fff" strokeOpacity=".4" strokeDasharray="2 6" />
        </svg>
        <div className="relative flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <Avatar name={me.data.full_name} seed={vpa} size="lg" className="ring-white/40" />
            <div>
              <p className="text-xs font-medium text-white/75">Good to see you,</p>
              <p className="text-xl font-extrabold tracking-tight">{firstName}</p>
            </div>
          </div>
          <Link href="/app/qr" aria-label="Show my QR code" className="rounded-xl bg-white/15 p-2 backdrop-blur transition hover:bg-white/25">
            <QrCode className="h-5 w-5" aria-hidden />
          </Link>
        </div>
        <button
          type="button"
          onClick={() => vpa && void navigator.clipboard?.writeText(vpa).then(() => toast.success("UPI ID copied"), () => {})}
          className="relative mt-3 inline-flex max-w-full items-center gap-1.5 rounded-full bg-black/15 px-3 py-1 font-mono text-xs text-white/95 backdrop-blur hover:bg-black/25"
          aria-label={`Copy UPI ID ${vpa ?? ""}`}
        >
          <span className="truncate" data-testid="my-vpa">{vpa}</span>
          <Copy className="h-3 w-3 shrink-0 opacity-70" aria-hidden />
        </button>
        <div className="relative mt-5 grid grid-cols-[1fr_auto] items-end gap-3">
          <div className="min-w-0">
            <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-white/70">
              {primary ? `${primary.account.bank_name} · ${primary.account.masked_number}` : "No bank linked"}
            </p>
            <AnimatePresence mode="wait" initial={false}>
              {balance !== null ? (
                <motion.div key="bal" initial={{ opacity: 0, filter: "blur(8px)", y: 6 }} animate={{ opacity: 1, filter: "blur(0px)", y: 0 }} exit={{ opacity: 0 }} className="flex items-center gap-2">
                  <p className="text-3xl font-extrabold tracking-tight" data-testid="balance"><CountUp value={balance} format={rupees} /></p>
                  <button type="button" onClick={() => setBalance(null)} aria-label="Hide balance" className="rounded-full p-1 text-white/70 hover:bg-white/15 hover:text-white"><EyeOff className="h-4 w-4" aria-hidden /></button>
                </motion.div>
              ) : (
                <motion.div key="hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-1 flex flex-col items-start gap-1.5">
                  <span aria-hidden className="whitespace-nowrap text-2xl font-extrabold tracking-[0.15em] text-white/60">₹ ••••••</span>
                  {primary?.pin_set && (
                    <button type="button" onClick={() => setChecking(true)} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-white px-3 py-1 text-xs font-bold text-[#0a5f55] shadow-md transition hover:scale-[1.03]">
                      <Eye className="h-3.5 w-3.5" aria-hidden /> Check balance
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <Link href="/app/wallet" className="rounded-2xl border border-white/20 bg-white/10 px-3 py-2 text-right backdrop-blur transition hover:bg-white/20">
            <span className="flex items-center justify-end gap-1 text-[11px] font-medium text-white/75"><Wallet className="h-3.5 w-3.5" aria-hidden /> PayNova Balance</span>
            <span className="block text-base font-bold">{rupees(me.data.wallet.balance_paise)}</span>
          </Link>
        </div>
      </section>

      <AnimatePresence initial={false}>
        {checking && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
            <Card className="p-4">
              <PinPad title="Enter UPI PIN to check balance" subtitle={primary?.account.bank_name} error={pinError} onSubmit={checkBalance} onCancel={() => { setChecking(false); setPinError(null); }} />
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      {me.data.linked_accounts.length === 0 && (
        <Link href="/app/link" className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-primary bg-primary/5 p-4 text-sm">
          <span><span className="font-bold text-primary">Link a bank account</span> to start paying with UPI.</span>
          <ChevronRight className="h-4 w-4 text-primary" aria-hidden />
        </Link>
      )}

      {pending.length > 0 && (
        <Link href="/app/requests" className="flex items-center justify-between gap-3 rounded-2xl border border-brand-2/40 bg-accent p-4 text-accent-foreground shadow-sm">
          <span className="flex items-center gap-3">
            <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-brand-2 text-[#2b1a00]">
              <ArrowDownLeft className="h-4 w-4" aria-hidden />
              <span className="absolute -right-1 -top-1 h-3 w-3 animate-ping rounded-full bg-brand-2" aria-hidden />
            </span>
            <span className="text-sm font-semibold">{pending.length} payment request{pending.length > 1 ? "s" : ""} waiting</span>
          </span>
          <span className="text-sm font-bold underline-offset-4 hover:underline">Review</span>
        </Link>
      )}

      <nav aria-label="Quick actions">
        <StaggerList className="grid grid-cols-4 gap-x-2 gap-y-4">
          {actions.map(({ href, label, icon: Icon, tone }) => (
            <StaggerItem key={href}>
              <Link href={href} className="group flex flex-col items-center gap-1.5 rounded-xl text-center text-[11px] font-semibold leading-tight">
                <span className={`flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br ${tone} text-white shadow-[0_10px_20px_-10px_rgb(0_0_0/0.45)] transition group-hover:-translate-y-0.5 group-active:scale-95`}>
                  <Icon className="h-6 w-6" aria-hidden />
                </span>
                {label}
              </Link>
            </StaggerItem>
          ))}
        </StaggerList>
      </nav>

      {recentPayees.length > 0 && (
        <section aria-labelledby="people-h">
          <h2 id="people-h" className="mb-2 text-sm font-bold">People</h2>
          <ul className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
            {recentPayees.map((p) => (
              <li key={p.vpa}>
                <Link href={`/app/pay?pa=${encodeURIComponent(p.vpa)}`} className="flex w-16 flex-col items-center gap-1 text-center text-[11px] font-medium" aria-label={`Pay ${p.name}`}>
                  <Avatar name={p.name} seed={p.vpa} size="lg" />
                  <span className="w-full truncate">{p.name.split(" ")[0]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {insight.data && (
        <Link href="/app/insights" className="flex gap-3 rounded-2xl border border-border bg-gradient-to-br from-accent/80 via-card to-card p-4 text-sm shadow-[var(--shadow-soft)] transition hover:border-brand-2/60">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-2/20 text-[color-mix(in_oklab,var(--brand-2),black_35%)] dark:text-brand-2"><Sparkles className="h-5 w-5" aria-hidden /></span>
          <span><span className="font-bold">Spend insight · </span>{insight.data.answer}</span>
        </Link>
      )}

      <Link href="/app/sms" className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3 text-sm shadow-[var(--shadow-soft)] hover:border-primary/50">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-white"><MessageSquareText className="h-4.5 w-4.5" aria-hidden /></span>
        <span className="flex-1"><span className="font-bold">Demo phone</span><span className="block text-xs text-muted-foreground">See the OTPs and bank SMS alerts sent to you</span></span>
        <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
      </Link>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-bold">Recent activity</h2>
          <Link href="/app/history" className="text-sm font-semibold text-primary">See all</Link>
        </div>
        <Card className="px-2 py-1">
          {recent.isLoading && <div className="space-y-2 p-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>}
          {recent.data?.items.length === 0 && <EmptyState title="No payments yet" description="Your transactions will show up here." />}
          <StaggerList className="divide-y divide-border/70">{recent.data?.items.map((t) => <StaggerItem key={t.id}><TxnRow t={t} /></StaggerItem>)}</StaggerList>
        </Card>
      </section>
    </div>
  );
}
