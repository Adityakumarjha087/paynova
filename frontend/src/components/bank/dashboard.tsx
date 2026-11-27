"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { bankApi } from "@/lib/api";
import { dateTime, rupees } from "@/lib/format";
import { AccountStatus } from "./bank-ui";
import { useBank } from "./bank-frame";
import type { BankMe } from "./bank-types";

export function useBankMe() {
  const bank = useBank();
  return useQuery({ queryKey: ["bank-me", bank.code], queryFn: () => bankApi<BankMe>(bank.code, "/me") });
}

export function BankDashboard() {
  const bank = useBank();
  const me = useBankMe();
  if (me.isLoading) return <Skeleton className="h-64 w-full" />;
  if (me.isError || !me.data) return <ErrorState message="Could not load your accounts" onRetry={() => void me.refetch()} />;
  const { customer, accounts, recent } = me.data;
  const total = accounts.reduce((s, a) => s + a.balance_paise, 0);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Welcome, {customer.full_name}</h1>
        <p className="text-sm text-muted-foreground">
          Customer ID {customer.customer_id} · KYC {customer.kyc_status} · Total balance{" "}
          <span className="font-medium text-foreground" data-testid="total-balance">
            {rupees(total)}
          </span>
        </p>
      </div>
      <section aria-label="Accounts" className="grid gap-4 md:grid-cols-2">
        {accounts.map((a) => (
          <Card key={a.id}>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="capitalize">{a.label}</CardTitle>
                <AccountStatus status={a.status} upi={a.upi_enabled} />
              </div>
              <CardDescription className="font-mono">
                {a.account_number} · IFSC {a.ifsc}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex items-end justify-between">
              <div>
                <p className="text-xs text-muted-foreground">Available balance</p>
                <p className="text-2xl font-semibold" data-testid="account-balance">
                  {rupees(a.balance_paise)}
                </p>
              </div>
              <Link href={`/bank/${bank.code}/statement?account=${a.id}`} className="text-sm font-medium text-primary hover:underline">
                View statement
              </Link>
            </CardContent>
          </Card>
        ))}
      </section>
      <Card>
        <CardHeader>
          <CardTitle>Recent transactions</CardTitle>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <EmptyState title="No transactions yet" />
          ) : (
            <ul className="divide-y divide-border">
              {recent.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="flex items-center gap-3">
                    {t.direction === "credit" ? (
                      <ArrowDownLeft className="h-5 w-5 text-success" aria-label="Credit" />
                    ) : (
                      <ArrowUpRight className="h-5 w-5 text-destructive" aria-label="Debit" />
                    )}
                    <div>
                      <p className="text-sm font-medium">
                        {t.direction === "credit" ? t.payer_name : t.payee_name}{" "}
                        <span className="text-xs text-muted-foreground">
                          {t.channel === "upi" ? "UPI" : t.type}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {dateTime(t.created_at)} · UTR <span className="font-mono">{t.utr}</span>
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className={t.direction === "credit" ? "font-medium text-success" : "font-medium"}>
                      {t.direction === "credit" ? "+" : "−"}
                      {rupees(t.amount_paise)}
                    </p>
                    <StatusBadge status={t.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
