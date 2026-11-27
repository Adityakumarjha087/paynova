"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ProductArt } from "@/components/checkout/product-art";
import { StoreShell } from "@/components/checkout/store-shell";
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
      <h1 className="text-2xl font-bold tracking-tight">Small things, well made</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        A sample shop that integrates PayNova Checkout: the store&apos;s server creates an order with its API key, you pay
        on the hosted checkout, and the store verifies the signature.
      </p>
      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {products.isLoading &&
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-72 w-full" />)}
        {products.isError && (
          <div className="sm:col-span-2 lg:col-span-4">
            <ErrorState message="Could not load products" onRetry={() => void products.refetch()} />
          </div>
        )}
        {products.data?.map((p) => (
          <Card key={p.id} className="flex flex-col overflow-hidden">
            <CardContent className="flex flex-1 flex-col gap-3 p-4">
              <ProductArt id={p.id} name={p.name} />
              <div className="flex-1">
                <h2 className="font-semibold">{p.name}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-semibold tabular-nums">{rupees(p.price_paise)}</span>
                <Button
                  size="sm"
                  aria-label={`Buy ${p.name}`}
                  disabled={buy.isPending}
                  onClick={() => {
                    setError(null);
                    buy.mutate(p.id);
                  }}
                >
                  {buy.isPending && buy.variables === p.id ? "Starting…" : "Buy now"}
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </StoreShell>
  );
}
