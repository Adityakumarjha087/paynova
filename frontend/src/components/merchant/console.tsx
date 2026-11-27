"use client";

import { useQuery } from "@tanstack/react-query";
import { LogOut, Store } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { DemoBanner, Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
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

type TabId = (typeof MERCHANT_TABS)[number]["id"];

function Header({ name, onLogout }: { name?: string | null; onLogout?: () => void }) {
  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
        <Link href="/" className="flex items-center gap-2">
          <Logo />
          <span className="hidden rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary sm:inline">Merchant</span>
        </Link>
        <div className="flex items-center gap-2">
          {name && (
            <span className="hidden items-center gap-1 text-sm text-muted-foreground sm:flex">
              <Store className="h-4 w-4" aria-hidden /> {name}
            </span>
          )}
          <Link href="/docs/gateway" className="text-sm text-primary hover:underline">API docs</Link>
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
      <div className="min-h-screen">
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
      <div className="min-h-screen">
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
      <div className="min-h-screen">
        <DemoBanner />
        <Header name={me.data?.full_name} onLogout={signOut} />
        <div className="mx-auto max-w-md p-6">
          <Card>
            <CardContent className="space-y-3 p-6 text-center">
              <Store className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden />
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
    <div className="min-h-screen">
      <DemoBanner />
      <Header name={me.data.full_name} onLogout={signOut} />
      <div className="mx-auto max-w-6xl px-4 py-6">
        <h1 className="text-2xl font-bold tracking-tight">{me.data.full_name}</h1>
        <p className="text-sm text-muted-foreground">PayNova Checkout · sandbox mode</p>
        <div role="tablist" aria-label="Merchant sections" className="mt-4 flex gap-1 overflow-x-auto border-b border-border">
          {MERCHANT_TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "whitespace-nowrap px-3 py-2 text-sm font-medium",
                tab === t.id ? "border-b-2 border-primary text-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" className="mt-5">
          <Active />
        </div>
      </div>
    </div>
  );
}
