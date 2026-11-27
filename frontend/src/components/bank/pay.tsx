"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { Label, Select } from "@/components/ui/input";
import { bankApi, post } from "@/lib/api";
import { rupees } from "@/lib/format";
import type { Account, GatewayPayment } from "@/lib/types";
import { useBank } from "./bank-frame";
import { errorMessage } from "./bank-ui";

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

  if (info.isLoading) return <Skeleton className="mx-auto h-64 max-w-md" />;
  if (info.isError || !info.data) return <ErrorState message={errorMessage(info.error, "Payment not found")} />;
  const { payment, merchant, accounts } = info.data;
  const waiting = payment.status === "requires_bank_auth";
  return (
    <Card className="mx-auto w-full max-w-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-primary" aria-hidden /> Authorise payment
        </CardTitle>
        <CardDescription>
          {bank.name} net-banking · requested via PayNova Checkout
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="rounded-lg bg-muted p-4">
          <p className="text-sm text-muted-foreground">Pay to</p>
          <p className="font-semibold">{merchant}</p>
          <p className="mt-2 text-3xl font-bold" data-testid="nb-amount">
            {rupees(payment.amount)}
          </p>
          <p className="mt-1 font-mono text-xs text-muted-foreground">{payment.id}</p>
        </div>
        {!waiting ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm">This payment is already {payment.status.replace(/_/g, " ")}.</p>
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
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={() => decline.mutate()} disabled={decline.isPending || approve.isPending}>
                Cancel payment
              </Button>
              <Button onClick={() => approve.mutate()} disabled={approve.isPending || decline.isPending || !accounts.length}>
                {approve.isPending ? "Authorising…" : "Approve payment"}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Only same-site relative paths are allowed as return targets (no open redirects). */
export function safeReturn(target: string | null): string | null {
  if (!target || !target.startsWith("/") || target.startsWith("//") || target.includes("\\")) return null;
  return target;
}
