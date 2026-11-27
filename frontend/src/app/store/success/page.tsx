"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BadgeCheck, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ProductArt } from "@/components/checkout/product-art";
import { StoreShell } from "@/components/checkout/store-shell";
import { CountUp, OutcomeMark } from "@/components/motion/payment-anim";
import { FadeIn } from "@/components/motion/transitions";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/feedback";
import { ApiError, post, publicApi } from "@/lib/api";
import { rupees } from "@/lib/format";
import { cn } from "@/lib/utils";

interface VerifiedOrder {
  id: string;
  product: string;
  amount: number;
  status: string;
  order_id: string;
  payment_id: string | null;
  paid_via: string | null;
}

function SuccessInner() {
  const search = useSearchParams();
  const order_id = search.get("order_id") ?? "";
  const payment_id = search.get("payment_id") ?? "";
  const signature = search.get("signature") ?? "";
  const verify = useQuery({
    queryKey: ["store-verify", order_id, payment_id, signature],
    queryFn: () => publicApi<VerifiedOrder>("/api/demo-store/verify", post({ order_id, payment_id, signature })),
    enabled: !!(order_id && payment_id && signature),
    retry: false,
  });

  const products = useQuery({
    queryKey: ["store-products"],
    queryFn: () => publicApi<{ id: string; name: string }[]>("/api/demo-store/products"),
    enabled: !!verify.data,
  });
  const productId = products.data?.find((p) => p.name === verify.data?.product)?.id ?? "";

  return (
    <Card className="relative mx-auto max-w-lg overflow-hidden shadow-[var(--shadow-lift)] dark:shadow-none">
      {verify.data && <div aria-hidden className="absolute inset-x-0 top-0 h-48 bg-gradient-to-b from-success/12 to-transparent" />}
      <CardContent className="relative flex flex-col items-center gap-3 p-6 text-center sm:p-10">
        {verify.isLoading ? (
          <div className="flex flex-col items-center gap-4 py-8">
            <span aria-hidden className="relative flex h-16 w-16 items-center justify-center">
              <span className="absolute inset-0 rounded-full border-4 border-primary/15" />
              <span className="absolute inset-0 animate-spin rounded-full border-4 border-transparent border-t-primary" />
              <ShieldCheck className="h-6 w-6 text-primary" />
            </span>
            <Spinner label="Verifying payment signature…" />
          </div>
        ) : verify.data ? (
          <>
            <OutcomeMark outcome="success" size={88} />
            <h1 className="text-2xl font-extrabold tracking-tight">Payment verified</h1>
            <p className="text-sm text-muted-foreground">Thank you! Your order is confirmed.</p>
            <p className="text-4xl font-extrabold tracking-tight text-success">
              <CountUp value={verify.data.amount} format={rupees} />
            </p>
            <FadeIn delay={0.35} className="mt-3 w-full">
              <div className="flex items-center gap-3 rounded-2xl border border-border/70 bg-muted/30 p-3 text-left">
                <ProductArt id={productId} name={verify.data.product} size="sm" className="h-14 w-14 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold" data-testid="store-product">
                    {verify.data.product}
                  </p>
                  <p className="text-xs text-muted-foreground">Qty 1 · paid via {verify.data.paid_via ?? "PayNova Checkout"}</p>
                </div>
                <p className="shrink-0 font-bold tabular-nums">{rupees(verify.data.amount)}</p>
              </div>
              <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-2xl border border-border/70 p-4 text-left text-sm">
                <dt className="text-muted-foreground">Amount</dt>
                <dd className="text-right font-semibold tabular-nums">{rupees(verify.data.amount)}</dd>
                <dt className="text-muted-foreground">Order</dt>
                <dd className="truncate text-right font-mono text-xs leading-5">{verify.data.order_id}</dd>
                <dt className="text-muted-foreground">Payment</dt>
                <dd className="truncate text-right font-mono text-xs leading-5">{verify.data.payment_id}</dd>
                <dt className="text-muted-foreground">Status</dt>
                <dd className="text-right">
                  <span className="inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-xs font-semibold capitalize text-success">
                    <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> {verify.data.status}
                  </span>
                </dd>
              </dl>
              <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-success" aria-hidden /> Signature checked server-side by the store
              </p>
            </FadeIn>
          </>
        ) : (
          <>
            <OutcomeMark outcome="failure" size={80} />
            <h1 className="text-xl font-bold">Payment could not be verified</h1>
            <p className="max-w-sm text-sm text-muted-foreground" role="alert">
              {verify.error instanceof ApiError
                ? verify.error.message
                : "The payment details are missing or the signature does not match."}
            </p>
          </>
        )}
        <Link href="/store" className={cn(buttonVariants({ variant: "outline" }), "mt-4")}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to the store
        </Link>
      </CardContent>
    </Card>
  );
}

export default function StoreSuccessPage() {
  return (
    <StoreShell>
      <Suspense fallback={<Spinner />}>
        <SuccessInner />
      </Suspense>
    </StoreShell>
  );
}
