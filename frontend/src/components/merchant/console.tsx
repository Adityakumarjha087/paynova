"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, BookOpen, CreditCard, KeyRound, Landmark, LayoutDashboard, LogOut, ReceiptText, RotateCcw, Store, Webhook, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DemoBanner, Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { FadeIn } from "@/components/motion/transitions";
import { Avatar } from "@/components/ui/avatar";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { ApiError, logout, psp } from "@/lib/api";
import { useSession } from "@/lib/session-store";
import type { Me } from "@/lib/types";
import { cn } from "@/lib/utils";
import { MerchantLogin } from "./login";
import { KeysTab, OrdersTab, OverviewTab, PaymentsTab, RefundsTab, SettlementsTab, WebhooksTab } from "./tabs";

export const MERCHANT_TABS = [
  { id: "overview", label: "Overview", Comp: OverviewTab },
  { id: "orders", label: "Orders", Comp: OrdersTab },
  { id: "payments", label: "Payments", Comp: PaymentsTab },
  { id: "refunds", label: "Refunds", Comp: RefundsTab },
  { id: "settlements", label: "Settlements", Comp: SettlementsTab },
  { id: "keys", label: "API keys", Comp: KeysTab },
  { id: "webhooks", label: "Webhooks", Comp: WebhooksTab },
] as const;

const TAB_ICONS: Record<string, LucideIcon> = {
  overview: LayoutDashboard,
  orders: ReceiptText,
  payments: CreditCard,
  refunds: RotateCcw,
  settlements: Landmark,
  keys: KeyRound,
  webhooks: Webhook,
};

type TabId = (typeof MERCHANT_TABS)[number]["id"];

function Header({ name, onLogout }: { name?: string | null; onLogout?: () => void }) {
  return (
    <header className="glass sticky top-0 z-30 border-b border-border/70">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
        <Link href="/" className="flex items-center gap-2 rounded-lg">
          <Logo />
          <span className="hidden rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary sm:inline">Merchant</span>
        </Link>
        <div className="flex items-center gap-1 sm:gap-2">
          {name && (
            <span className="hidden items-center gap-2 rounded-full border border-border bg-card px-1 py-1 pr-3 text-sm font-medium md:flex">
              <Avatar name={name} size="sm" className="h-6 w-6 text-[10px] ring-0" /> {name}
            </span>
          )}
          <Link href="/docs/gateway" className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-primary hover:bg-muted">
            <BookOpen className="h-4 w-4" aria-hidden /> API docs
          </Link>
          <ThemeToggle />
          {onLogout && (
            <Button variant="ghost" size="icon" aria-label="Sign out" onClick={onLogout}>
              <LogOut className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}

export function MerchantConsole() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const session = useSession("psp");
  const [tab, setTab] = useState<TabId>("overview");
  const me = useQuery({ queryKey: ["psp-me", session?.access_token], queryFn: () => psp<Me>("/me"), enabled: mounted && !!session });

  if (!mounted) return <div className="p-10 text-center"><Spinner /></div>;
  if (!session) {
    return (
      <div className="bg-mesh min-h-screen">
        <DemoBanner />
        <Header />
        <MerchantLogin />
      </div>
    );
  }
  const signOut = () => void logout("psp");
  if (me.isLoading) return <div className="p-10 text-center"><Spinner /></div>;
  if (me.isError) {
    return (
      <div className="bg-mesh min-h-screen">
        <DemoBanner />
        <Header onLogout={signOut} />
        <div className="mx-auto max-w-md p-6">
          <ErrorState message={me.error instanceof ApiError ? me.error.message : "Could not load your profile"} onRetry={() => void me.refetch()} />
        </div>
      </div>
    );
  }
  if (!me.data?.is_merchant) {
    return (
      <div className="bg-mesh min-h-screen">
        <DemoBanner />
        <Header name={me.data?.full_name} onLogout={signOut} />
        <div className="mx-auto max-w-md p-6">
          <Card>
            <CardContent className="space-y-3 p-6 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Store className="h-7 w-7" aria-hidden />
              </span>
              <h1 className="text-lg font-semibold">This account is not a merchant</h1>
              <p className="text-sm text-muted-foreground">
                The merchant console is for PayNova business accounts. Sign in with a merchant number (the Demo Store uses
                6000000002).
              </p>
              <Button variant="outline" onClick={signOut}>Sign in with another number</Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }
  const Active = MERCHANT_TABS.find((t) => t.id === tab)!.Comp;
  return (
    <div className="bg-mesh min-h-screen">
      <DemoBanner />
      <Header name={me.data.full_name} onLogout={signOut} />
      <div className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
        <FadeIn>
          <div className="bg-hero relative overflow-hidden rounded-3xl p-6 text-white shadow-[var(--shadow-lift)] sm:p-8">
            <div aria-hidden className="bg-dots absolute inset-0 opacity-20" />
            <div aria-hidden className="animate-float absolute -right-12 -top-16 h-56 w-56 rounded-full bg-white/10 blur-2xl" />
            <div className="relative flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-4">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25 backdrop-blur">
                  <Store className="h-7 w-7" aria-hidden />
                </span>
                <div className="min-w-0">
                  <h1 className="truncate text-2xl font-bold tracking-tight sm:text-3xl">{me.data.full_name}</h1>
                  <p className="mt-0.5 flex items-center gap-2 text-sm text-white/80">
                    <span className="inline-flex h-2 w-2 rounded-full bg-brand-2 shadow-[0_0_0_3px_rgb(255_255_255/0.15)]" aria-hidden />
                    PayNova Checkout · sandbox mode
                  </p>
                </div>
              </div>
              <Link
                href="/store"
                className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2 text-sm font-semibold ring-1 ring-white/25 backdrop-blur transition hover:bg-white/25 focus-visible:outline-white"
              >
                <ArrowLeftRight className="h-4 w-4" aria-hidden /> Try a test payment
              </Link>
            </div>
          </div>
        </FadeIn>
        <TabBar tab={tab} onChange={setTab} />
        <div role="tabpanel" id={`mtab-panel-${tab}`} aria-labelledby={`mtab-${tab}`} className="mt-6" tabIndex={0}>
          <FadeIn key={tab} y={6}>
            <Active />
          </FadeIn>
        </div>
      </div>
    </div>
  );
}

function TabBar({ tab, onChange }: { tab: TabId; onChange: (t: TabId) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const n = MERCHANT_TABS.length;
    const next = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(MERCHANT_TABS[next]!.id);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label="Merchant sections"
      className="mt-6 flex gap-1 overflow-x-auto rounded-2xl border border-border bg-card/80 p-1 shadow-[var(--shadow-soft)] backdrop-blur"
    >
      {MERCHANT_TABS.map((t, i) => {
        const Icon = TAB_ICONS[t.id]!;
        const selected = tab === t.id;
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            id={`mtab-${t.id}`}
            role="tab"
            type="button"
            aria-selected={selected}
            aria-controls={`mtab-panel-${t.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors",
              selected ? "bg-primary text-primary-foreground shadow-[var(--shadow-glow)]" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="h-4 w-4" aria-hidden />
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
