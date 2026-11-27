"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Info, Lock, ShieldCheck, Store } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FadeIn } from "@/components/motion/transitions";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { Label, Select } from "@/components/ui/input";
import { bankApi, post } from "@/lib/api";
import { rupees } from "@/lib/format";
import type { Account, GatewayPayment } from "@/lib/types";
import { useBank } from "./bank-frame";
import { BankEmblem, BankMotif, errorMessage } from "./bank-ui";

interface PaymentInfo {
  payment: GatewayPayment;
  merchant: string | null;
  accounts: (Account & { balance_paise: number })[];
}

/** Netbanking authorisation for a PayNova Checkout payment. */
export function NetbankingApproval({ paymentId }: { paymentId: string }) {
  const bank = useBank();
  const router = useRouter();
  const returnTo = useSearchParams().get("return_to");
  const [accountId, setAccountId] = useState("");
  const info = useQuery({
    queryKey: ["bank-gw-payment", bank.code, paymentId],
    queryFn: () => bankApi<PaymentInfo>(bank.code, `/gateway-payments/${paymentId}`),
  });
  const back = (p: GatewayPayment) =>
    router.push(safeReturn(returnTo) ?? `/checkout/${p.order_id ?? ""}`);
  const approve = useMutation({
    mutationFn: () =>
      bankApi<GatewayPayment>(
        bank.code,
        `/gateway-payments/${paymentId}/approve`,
        post({ account_id: accountId || info.data?.accounts[0]?.id }),
      ),
    onSuccess: (p) => {
      if (p.status === "captured") toast.success("Payment authorised");
      else toast.error(p.error_description ?? "Payment failed");
      back(p);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const decline = useMutation({
    mutationFn: () => bankApi<GatewayPayment>(bank.code, `/gateway-payments/${paymentId}/decline`, post()),
    onSuccess: (p) => back(p),
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (info.isLoading) return <Skeleton className="mx-auto h-96 max-w-lg rounded-3xl" />;
  if (info.isError || !info.data) return <ErrorState message={errorMessage(info.error, "Payment not found")} />;
  const { payment, merchant, accounts } = info.data;
  const waiting = payment.status === "requires_bank_auth";
  const chosen = accounts.find((a) => a.id === (accountId || accounts[0]?.id));
  return (
    <FadeIn className="mx-auto w-full max-w-lg">
      <ol aria-label="Payment steps" className="mb-4 flex items-center justify-center gap-2 text-[11px] font-semibold text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="flex h-5 w-5 items-center justify-center rounded-full bg-success text-white">
            <Check className="h-3 w-3" />
          </span>
          PayNova Checkout
        </li>
        <li aria-hidden className="h-px w-6 bg-border" />
        <li className="flex items-center gap-1.5 text-foreground" aria-current="step">
          <span aria-hidden className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground">2</span>
          {bank.short_name} approval
        </li>
        <li aria-hidden className="h-px w-6 bg-border" />
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[10px]">3</span>
          Merchant
        </li>
      </ol>
      <Card className="overflow-hidden shadow-[var(--shadow-lift)]">
        <div className="bg-hero relative isolate overflow-hidden p-6 text-white">
          <BankMotif theme={bank.theme} className="-right-12 -top-12 -z-10 h-56 w-56" />
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-sm font-semibold">
              <BankEmblem theme={bank.theme} onDark className="h-8 w-8" /> {bank.name}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold">
              <Lock className="h-3 w-3" aria-hidden /> Secure
            </span>
          </div>
          <h1 className="mt-5 flex items-center gap-2 text-lg font-bold">
            <ShieldCheck className="h-5 w-5" aria-hidden /> Authorise payment
          </h1>
          <p className="text-xs text-white/75">{bank.name} net-banking · requested via PayNova Checkout</p>
          <div className="mt-5 rounded-2xl bg-white/12 p-4 ring-1 ring-white/20 backdrop-blur">
            <p className="text-xs text-white/75">Pay to</p>
            <p className="flex items-center gap-2 text-base font-semibold">
              <Store className="h-4 w-4" aria-hidden /> {merchant}
            </p>
            <p className="mt-2 text-4xl font-extrabold tracking-tight tabular-nums" data-testid="nb-amount">
              {rupees(payment.amount)}
            </p>
            <p className="mt-1 truncate font-mono text-[11px] text-white/70">{payment.id}</p>
          </div>
        </div>
        <CardContent className="flex flex-col gap-4 pt-5">
          {!waiting ? (
            <div className="flex flex-col gap-3">
              <p className="rounded-xl bg-muted px-3 py-2 text-sm">This payment is already {payment.status.replace(/_/g, " ")}.</p>
              <Button onClick={() => back(payment)}>Return to merchant</Button>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="nb-account">Debit from account</Label>
                <Select id="nb-account" value={accountId || accounts[0]?.id} onChange={(e) => setAccountId(e.target.value)}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label} · {a.masked_number} · {rupees(a.balance_paise)}
                    </option>
                  ))}
                </Select>
                {chosen && (
                  <p className="text-xs text-muted-foreground">
                    Available after payment:{" "}
                    <span className={chosen.balance_paise < payment.amount ? "font-semibold text-destructive" : "font-semibold text-foreground"}>
                      {rupees(chosen.balance_paise - payment.amount)}
                    </span>
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" size="lg" onClick={() => decline.mutate()} disabled={decline.isPending || approve.isPending}>
                  Cancel payment
                </Button>
                <Button size="lg" onClick={() => approve.mutate()} disabled={approve.isPending || decline.isPending || !accounts.length}>
                  {approve.isPending ? "Authorising…" : "Approve payment"}
                </Button>
              </div>
              <p className="flex items-start gap-2 text-xs text-muted-foreground">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                Approving debits simulated money from your {bank.short_name} account and returns you to the merchant.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </FadeIn>
  );
}

/** Only same-site relative paths are allowed as return targets (no open redirects). */
export function safeReturn(target: string | null): string | null {
  if (!target || !target.startsWith("/") || target.startsWith("//") || target.includes("\\")) return null;
  return target;
}
