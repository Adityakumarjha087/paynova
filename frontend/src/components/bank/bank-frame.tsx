"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, CreditCard, LayoutDashboard, LogOut, ScrollText, ShieldCheck, Smartphone, UserRound } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { createContext, useContext } from "react";
import { DemoBanner } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { logout, publicApi } from "@/lib/api";
import { useSession } from "@/lib/session-store";
import { cn } from "@/lib/utils";
import type { BankInfo } from "./bank-types";
import { BankLogin } from "./bank-login";
import { BankEmblem } from "./bank-ui";

const BankCtx = createContext<BankInfo | null>(null);

export function useBank(): BankInfo {
  const b = useContext(BankCtx);
  if (!b) throw new Error("useBank outside BankFrame");
  return b;
}

const NAV = [
  ["", "Dashboard", LayoutDashboard],
  ["/statement", "Statement", ScrollText],
  ["/transfer", "Fund transfer", ArrowLeftRight],
  ["/cards", "Cards", CreditCard],
  ["/upi", "UPI", Smartphone],
  ["/profile", "Profile", UserRound],
] as const;

/** Themed chrome for a simulated bank's net-banking site. */
export function BankFrame({ children }: { children: React.ReactNode }) {
  const params = useParams<{ bankCode: string }>();
  const code = (params.bankCode ?? "").toUpperCase();
  const pathname = usePathname();
  const session = useSession(`bank:${code}`);
  const info = useQuery({
    queryKey: ["bank-info", code],
    queryFn: () => publicApi<BankInfo>(`/api/bank/${code}/info`),
  });

  if (info.isLoading) {
    return (
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col gap-6 px-4 py-6" role="status" aria-label="Loading bank">
        <Skeleton className="h-14 w-full" />
        <div className="grid gap-6 lg:grid-cols-[224px_1fr]">
          <Skeleton className="hidden h-80 lg:block" />
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  }
  if (info.isError || !info.data) {
    return (
      <div className="mx-auto max-w-md p-10">
        <ErrorState message="This bank does not exist in the simulation." />
      </div>
    );
  }
  const bank = info.data;
  const base = `/bank/${code}`;
  const isPay = pathname?.includes("/pay/");
  const showNav = !!session && !isPay;
  return (
    <BankCtx.Provider value={bank}>
      <div data-bank={bank.theme} className="min-h-screen bg-mesh text-foreground">
        <DemoBanner />
        <header className="no-print sticky top-0 z-30 border-b border-border/70 glass">
          <div aria-hidden className="bg-hero h-1 w-full" />
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
            <Link href={base} className="flex min-w-0 items-center gap-3 rounded-xl">
              <BankEmblem theme={bank.theme} />
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="truncate text-base font-bold tracking-tight">{bank.name}</span>
                <span className="hidden truncate text-xs text-muted-foreground sm:block">{bank.tagline}</span>
              </span>
            </Link>
            <div className="flex items-center gap-1.5">
              <span className="hidden items-center gap-1.5 rounded-full border border-border bg-card/70 px-2.5 py-1 text-[11px] font-semibold text-muted-foreground md:inline-flex">
                <ShieldCheck className="h-3.5 w-3.5 text-success" aria-hidden /> Secure session · Simulated
              </span>
              <ThemeToggle />
              {session && (
                <Button variant="outline" size="sm" onClick={() => void logout(`bank:${code}`)}>
                  <LogOut className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Log out</span>
                  <span className="sr-only sm:hidden">Log out</span>
                </Button>
              )}
            </div>
          </div>
        </header>
        <div
          className={cn(
            "mx-auto max-w-6xl px-4 py-6",
            showNav && "lg:grid lg:grid-cols-[224px_minmax(0,1fr)] lg:items-start lg:gap-8",
          )}
        >
          {showNav && (
            <aside className="no-print mb-5 lg:sticky lg:top-24 lg:mb-0">
              <nav
                aria-label="Net-banking"
                className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-col lg:rounded-2xl lg:border lg:border-border/70 lg:bg-card lg:p-2 lg:shadow-[var(--shadow-soft)] dark:lg:shadow-none"
              >
                {NAV.map(([href, label, Icon]) => {
                  const target = base + href;
                  const active = href === "" ? pathname === base : pathname?.startsWith(target);
                  return (
                    <Link
                      key={href}
                      href={target}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group relative flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors",
                        active
                          ? "bg-primary text-primary-foreground shadow-[var(--shadow-glow)] lg:bg-primary/10 lg:text-primary lg:shadow-none"
                          : "border border-border/70 bg-card text-muted-foreground hover:text-foreground lg:border-transparent lg:bg-transparent lg:hover:bg-muted",
                      )}
                    >
                      {active && <span aria-hidden className="absolute inset-y-2 left-0 hidden w-1 rounded-full bg-primary lg:block" />}
                      <Icon className="h-4 w-4 shrink-0" aria-hidden />
                      {label}
                    </Link>
                  );
                })}
              </nav>
              <div className="mt-4 hidden rounded-2xl border border-border/70 bg-card/70 p-4 text-xs text-muted-foreground lg:block">
                <p className="flex items-center gap-1.5 font-semibold text-foreground">
                  <ShieldCheck className="h-4 w-4 text-primary" aria-hidden /> Banking safely
                </p>
                <p className="mt-1.5 leading-relaxed">
                  {bank.short_name} will never ask for your password or OTP. Every balance here is simulated.
                </p>
              </div>
            </aside>
          )}
          <main className="min-w-0">{children}</main>
        </div>
      </div>
    </BankCtx.Provider>
  );
}

/** Renders the login card until the customer has a session at this bank. */
export function BankAuthed({ children }: { children: React.ReactNode }) {
  const bank = useBank();
  const session = useSession(`bank:${bank.code}`);
  if (!session) return <BankLogin code={bank.code} bankName={bank.name} theme={bank.theme} tagline={bank.tagline} />;
  return <>{children}</>;
}
