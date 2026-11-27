"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, ShoppingCart, Sparkles } from "lucide-react";
import { ProductArt, productTag } from "@/components/checkout/product-art";
import { StoreShell } from "@/components/checkout/store-shell";
import { FadeIn } from "@/components/motion/transitions";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { ApiError, post, publicApi } from "@/lib/api";
import { rupees } from "@/lib/format";

interface Product {
  id: string;
  name: string;
  price_paise: number;
  description: string;
}

interface StoreOrder {
  store_order_id: string;
  order_id: string;
  key_id: string;
  amount: number;
  checkout_url: string;
}

export default function StorePage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const products = useQuery({ queryKey: ["store-products"], queryFn: () => publicApi<Product[]>("/api/demo-store/products") });
  const buy = useMutation({
    mutationFn: (productId: string) => publicApi<StoreOrder>("/api/demo-store/orders", post({ product_id: productId })),
    onSuccess: (o) => router.push(`${o.checkout_url}&callback_url=${encodeURIComponent("/store/success")}`),
    onError: (e) => setError(e instanceof ApiError ? e.message : "Could not start checkout"),
  });

  return (
    <StoreShell>
      <section className="bg-hero relative isolate overflow-hidden rounded-3xl px-6 py-8 text-white shadow-[var(--shadow-lift)] sm:px-10 sm:py-12">
        <div aria-hidden className="bg-dots absolute inset-0 -z-10 opacity-20" />
        <div aria-hidden className="animate-float absolute -right-10 -top-12 -z-10 h-56 w-56 rounded-full bg-[#f2a71b]/30 blur-3xl" />
        <p className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.16em]">
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> Sample merchant
        </p>
        <h1 className="mt-4 max-w-xl text-3xl font-extrabold tracking-tight sm:text-4xl">Small things, well made</h1>
        <p className="mt-3 max-w-2xl text-sm text-white/85 sm:text-base">
          A sample shop that integrates PayNova Checkout: the store&apos;s server creates an order with its API key, you pay
          on the hosted checkout, and the store verifies the signature.
        </p>
        <ol className="mt-6 flex flex-wrap gap-2 text-xs font-semibold" aria-label="How it works">
          {["Create order", "Pay on hosted checkout", "Verify signature"].map((step, i) => (
            <li key={step} className="inline-flex items-center gap-2 rounded-full bg-white/12 px-3 py-1.5 ring-1 ring-white/20 backdrop-blur">
              <span aria-hidden className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[10px] font-bold text-[color:var(--hero-from)]">
                {i + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
      </section>
      {error && (
        <p role="alert" className="mt-5 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="mt-8 flex items-end justify-between gap-3">
        <h2 className="text-lg font-bold tracking-tight">Featured products</h2>
        <p className="hidden text-xs text-muted-foreground sm:block">Pay with UPI, card or netbanking · sandbox</p>
      </div>
      <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {products.isLoading &&
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-80 w-full rounded-2xl" />)}
        {products.isError && (
          <div className="sm:col-span-2 lg:col-span-4">
            <ErrorState message="Could not load products" onRetry={() => void products.refetch()} />
          </div>
        )}
        {products.data?.map((p, i) => (
          <FadeIn key={p.id} delay={i * 0.06} className="h-full">
            <Card className="group flex h-full flex-col overflow-hidden transition-all duration-300 hover:-translate-y-1 hover:shadow-[var(--shadow-lift)]">
              <CardContent className="flex flex-1 flex-col gap-4 p-3">
                <ProductArt id={p.id} name={p.name} />
                <div className="flex-1 px-1">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{productTag(p.id)}</p>
                  <h2 className="mt-0.5 font-bold tracking-tight">{p.name}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
                </div>
                <div className="flex items-center justify-between gap-2 px-1 pb-1">
                  <span className="text-lg font-extrabold tabular-nums">{rupees(p.price_paise)}</span>
                  <Button
                    size="sm"
                    aria-label={`Buy ${p.name}`}
                    disabled={buy.isPending}
                    onClick={() => {
                      setError(null);
                      buy.mutate(p.id);
                    }}
                  >
                    {buy.isPending && buy.variables === p.id ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Starting…
                      </>
                    ) : (
                      <>
                        <ShoppingCart className="h-3.5 w-3.5" aria-hidden /> Buy now
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </FadeIn>
        ))}
      </div>
    </StoreShell>
  );
}
