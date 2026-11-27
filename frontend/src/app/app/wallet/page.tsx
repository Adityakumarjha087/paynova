"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Wallet } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { BackHeader } from "@/components/app/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { ApiError, newIdempotencyKey, post, psp } from "@/lib/api";
import { rupees, toPaise } from "@/lib/format";

interface WalletInfo { balance_paise: number; max_balance_paise: number; txn_limit_paise: number; gateway_provider: string; razorpay_key_id: string | null }
interface Topup { provider: "demo" | "razorpay"; order_id: string; key_id: string; amount: number; checkout_url?: string; name?: string; description?: string; prefill?: Record<string, string> }

declare global {
  interface Window { Razorpay?: new (opts: Record<string, unknown>) => { open: () => void } }
}

function loadRazorpay(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

function WalletInner() {
  const qc = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  const wallet = useQuery({ queryKey: ["wallet"], queryFn: () => psp<WalletInfo>("/wallet") });
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState<number | null>(null);
  const verifying = useRef(false);

  const verify = async (order_id: string, payment_id: string, signature: string) => {
    if (verifying.current) return;
    verifying.current = true;
    try {
      const r = await psp<{ wallet_balance_paise: number }>("/wallet/topup/verify", post({ order_id, payment_id, signature }));
      setVerified(r.wallet_balance_paise);
      void qc.invalidateQueries({ queryKey: ["wallet"] });
      void qc.invalidateQueries({ queryKey: ["me"] });
      router.replace("/app/wallet");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not verify payment");
    } finally {
      verifying.current = false;
    }
  };

  // Returning from the hosted checkout with the gateway's signed response.
  useEffect(() => {
    const o = params.get("order_id"), p = params.get("payment_id"), s = params.get("signature");
    if (o && p && s) void verify(o, p, s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const paise = toPaise(amount);
    if (!paise) return toast.error("Enter a valid amount");
    setBusy(true);
    try {
      const t = await psp<Topup>("/wallet/topup", post({ amount: (paise / 100).toFixed(2) }, { "Idempotency-Key": newIdempotencyKey() }));
      if (t.provider === "razorpay") {
        if (!(await loadRazorpay()) || !window.Razorpay) throw new Error("Could not load the payment gateway");
        new window.Razorpay({
          key: t.key_id, order_id: t.order_id, amount: t.amount, currency: "INR", name: t.name, description: t.description, prefill: t.prefill,
          handler: (resp: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) =>
            verify(resp.razorpay_order_id, resp.razorpay_payment_id, resp.razorpay_signature),
          theme: { color: "#0b6e62" },
        }).open();
      } else {
        router.push(t.checkout_url!);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <BackHeader title="PayNova Balance" />
      <Card className="flex items-center gap-4 p-5">
        <Wallet className="h-10 w-10 text-primary" aria-hidden />
        <div>
          <p className="text-sm text-muted-foreground">Available balance</p>
          <p className="text-2xl font-bold" data-testid="wallet-balance">{rupees(wallet.data?.balance_paise)}</p>
          <p className="text-xs text-muted-foreground">Max {rupees(wallet.data?.max_balance_paise)} · PIN-less payments up to {rupees(wallet.data?.txn_limit_paise)}</p>
        </div>
      </Card>
      {verified !== null && (
        <p role="status" className="flex items-center gap-2 rounded-lg bg-success/10 p-3 text-sm text-success"><CheckCircle2 className="h-4 w-4" /> Money added. New balance {rupees(verified)}.</p>
      )}
      <form onSubmit={add} className="space-y-3 rounded-xl border border-border bg-card p-4">
        <Label htmlFor="topup-amount">Add money (₹)</Label>
        <Input id="topup-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder="500" />
        <div className="flex gap-2">{[100, 500, 1000].map((v) => <button key={v} type="button" onClick={() => setAmount(String(v))} className="rounded-full bg-muted px-3 py-1 text-sm">+₹{v}</button>)}</div>
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Opening checkout…" : "Proceed to add money"}</Button>
        <p className="text-xs text-muted-foreground">
          Paid through {wallet.data?.gateway_provider === "razorpay" && wallet.data.razorpay_key_id ? "Razorpay (test mode)" : "the PayNova Checkout sandbox"} — UPI, card or netbanking.
        </p>
      </form>
    </div>
  );
}

export default function WalletPage() {
  return <Suspense><WalletInner /></Suspense>;
}
