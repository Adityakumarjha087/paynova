"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronRight, CreditCard, Download, ShieldCheck, Smartphone, UserRound, Wallet } from "lucide-react";
import Link from "next/link";
import { CountUp } from "@/components/motion/payment-anim";
import { FadeIn, StaggerItem, StaggerList } from "@/components/motion/transitions";
import { StatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { bankApi } from "@/lib/api";
import { dateTime, rupees } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AccountStatus, BankMotif } from "./bank-ui";
import { useBank } from "./bank-frame";
import type { BankMe } from "./bank-types";

export function useBankMe() {
  const bank = useBank();
  return useQuery({ queryKey: ["bank-me", bank.code], queryFn: () => bankApi<BankMe>(bank.code, "/me") });
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export function BankDashboard() {
  const bank = useBank();
  const me = useBankMe();
  if (me.isLoading) {
    return (
      <div className="flex flex-col gap-6" role="status" aria-label="Loading accounts">
        <Skeleton className="h-52 w-full rounded-3xl" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (me.isError || !me.data) return <ErrorState message="Could not load your accounts" onRetry={() => void me.refetch()} />;
  const { customer, accounts, recent } = me.data;
  const total = accounts.reduce((s, a) => s + a.balance_paise, 0);
  const base = `/bank/${bank.code}`;
  const credits = recent.filter((t) => t.direction === "credit").reduce((s, t) => s + t.amount_paise, 0);
  const debits = recent.filter((t) => t.direction !== "credit").reduce((s, t) => s + t.amount_paise, 0);
  const quick = [
    { href: `${base}/transfer`, label: "Send money", hint: "NEFT · IMPS", icon: ArrowLeftRight },
    { href: `${base}/statement`, label: "Get statement", hint: "CSV · PDF", icon: Download },
    { href: `${base}/cards`, label: "Card limits", hint: "Block · online", icon: CreditCard },
    { href: `${base}/upi`, label: "UPI settings", hint: "Linked apps", icon: Smartphone },
  ];

  return (
    <div className="flex flex-col gap-6">
      <FadeIn>
        <section
          aria-label="Total balance"
          className="bg-hero relative isolate overflow-hidden rounded-3xl p-6 text-white shadow-[var(--shadow-lift)] sm:p-8"
        >
          <BankMotif theme={bank.theme} className="-right-10 -top-16 -z-10 h-72 w-72 sm:h-96 sm:w-96" />
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm text-white/80">{greeting()},</p>
              <h1 className="truncate text-2xl font-bold tracking-tight sm:text-3xl">Welcome, {customer.full_name}</h1>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/75">
                <span>
                  Customer ID <span className="font-mono text-white">{customer.customer_id}</span>
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 font-semibold capitalize text-white">
                  <ShieldCheck className="h-3 w-3" aria-hidden /> KYC {customer.kyc_status}
                </span>
              </p>
            </div>
            <Link
              href={`${base}/profile`}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/30 bg-white/10 px-3 py-1.5 text-xs font-semibold backdrop-blur transition hover:bg-white/20 focus-visible:outline-white"
            >
              <UserRound className="h-3.5 w-3.5" aria-hidden /> My profile
            </Link>
          </div>
          <div className="mt-8 flex flex-wrap items-end justify-between gap-6">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/70">Total balance</p>
              <p className="mt-1 text-4xl font-extrabold tracking-tight sm:text-5xl" data-testid="total-balance">
                <CountUp value={total} format={rupees} duration={0.8} />
              </p>
              <p className="mt-1 text-xs text-white/70">
                Across {accounts.length} account{accounts.length === 1 ? "" : "s"} · simulated money
              </p>
            </div>
            {recent.length > 0 && (
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-2xl bg-white/12 px-3 py-2 ring-1 ring-white/20 backdrop-blur">
                  <dt className="flex items-center gap-1 text-white/70">
                    <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden /> Recent in
                  </dt>
                  <dd className="mt-0.5 text-sm font-bold tabular-nums">{rupees(credits)}</dd>
                </div>
                <div className="rounded-2xl bg-white/12 px-3 py-2 ring-1 ring-white/20 backdrop-blur">
                  <dt className="flex items-center gap-1 text-white/70">
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden /> Recent out
                  </dt>
                  <dd className="mt-0.5 text-sm font-bold tabular-nums">{rupees(debits)}</dd>
                </div>
              </dl>
            )}
          </div>
        </section>
      </FadeIn>

      <nav aria-label="Quick links">
        <StaggerList as="ul" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {quick.map(({ href, label, hint, icon: Icon }) => (
            <StaggerItem as="li" key={href} className="min-w-0">
              <Link
                href={href}
                className="group flex h-full items-center gap-3 rounded-2xl border border-border/70 bg-card p-3 shadow-[var(--shadow-soft)] transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[var(--shadow-lift)] dark:shadow-none sm:p-4"
              >
                <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary transition group-hover:bg-primary group-hover:text-primary-foreground">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{hint}</span>
                </span>
              </Link>
            </StaggerItem>
          ))}
        </StaggerList>
      </nav>

      <section aria-label="Accounts" className="flex flex-col gap-3">
        <h2 className="text-lg font-bold tracking-tight">Your accounts</h2>
        <div className={cn("grid gap-4", accounts.length > 1 && "md:grid-cols-2")}>
          {accounts.map((a, i) => (
            <FadeIn key={a.id} delay={0.05 * i} className="min-w-0">
              <Card className="group relative h-full overflow-hidden transition hover:shadow-[var(--shadow-lift)]">
                <span aria-hidden className="bg-hero absolute inset-x-0 top-0 h-1" />
                <CardHeader className="pt-6">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                        <Wallet className="h-5 w-5" />
                      </span>
                      <div className="min-w-0">
                        <CardTitle className="truncate capitalize">{a.label}</CardTitle>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {a.account_number} · IFSC {a.ifsc}
                        </p>
                      </div>
                    </div>
                    <AccountStatus status={a.status} upi={a.upi_enabled} />
                  </div>
                </CardHeader>
                <CardContent className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-xs text-muted-foreground">Available balance</p>
                    <p className="text-2xl font-bold tracking-tight tabular-nums" data-testid="account-balance">
                      {rupees(a.balance_paise)}
                    </p>
                  </div>
                  <Link
                    href={`${base}/statement?account=${a.id}`}
                    className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-sm font-semibold text-primary transition hover:bg-primary/10"
                  >
                    View statement <ChevronRight className="h-4 w-4" aria-hidden />
                  </Link>
                </CardContent>
              </Card>
            </FadeIn>
          ))}
        </div>
      </section>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Recent transactions</CardTitle>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <EmptyState title="No transactions yet" description="Transfers and UPI payments will show up here." />
          ) : (
            <StaggerList as="ul" className="flex flex-col">
              {recent.map((t) => {
                const credit = t.direction === "credit";
                return (
                  <StaggerItem
                    as="li"
                    key={t.id}
                    className="flex items-center justify-between gap-3 border-b border-border/60 py-3 last:border-0"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={cn(
                          "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
                          credit ? "bg-success/12 text-success" : "bg-destructive/10 text-destructive",
                        )}
                      >
                        {credit ? (
                          <ArrowDownLeft className="h-5 w-5" aria-label="Credit" />
                        ) : (
                          <ArrowUpRight className="h-5 w-5" aria-label="Debit" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">
                          {credit ? t.payer_name : t.payee_name}{" "}
                          <span className="ml-1 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
                            {t.channel === "upi" ? "UPI" : t.type}
                          </span>
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {dateTime(t.created_at)} · UTR <span className="font-mono">{t.utr}</span>
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className={cn("font-bold tabular-nums", credit ? "text-success" : "text-foreground")}>
                        {credit ? "+" : "−"}
                        {rupees(t.amount_paise)}
                      </p>
                      <StatusBadge status={t.status} />
                    </div>
                  </StaggerItem>
                );
              })}
            </StaggerList>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
