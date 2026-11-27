"use client";

import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, XCircle } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { StoreShell } from "@/components/checkout/store-shell";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/feedback";
import { ApiError, post, publicApi } from "@/lib/api";
import { rupees } from "@/lib/format";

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

  return (
    <Card className="mx-auto max-w-md">
      <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
        {verify.isLoading ? (
          <Spinner label="Verifying payment signature…" />
        ) : verify.data ? (
          <>
            <CheckCircle2 className="animate-pop h-14 w-14 text-success" aria-hidden />
            <h1 className="text-xl font-semibold">Payment verified</h1>
            <p className="text-sm text-muted-foreground">Thank you! Your order is confirmed.</p>
            <dl className="mt-2 grid w-full grid-cols-2 gap-x-4 gap-y-1 text-left text-sm">
              <dt className="text-muted-foreground">Product</dt>
              <dd data-testid="store-product">{verify.data.product}</dd>
              <dt className="text-muted-foreground">Amount</dt>
              <dd>{rupees(verify.data.amount)}</dd>
              <dt className="text-muted-foreground">Order</dt>
              <dd className="truncate font-mono text-xs">{verify.data.order_id}</dd>
              <dt className="text-muted-foreground">Payment</dt>
              <dd className="truncate font-mono text-xs">{verify.data.payment_id}</dd>
              <dt className="text-muted-foreground">Status</dt>
              <dd className="font-medium text-success">{verify.data.status}</dd>
            </dl>
          </>
        ) : (
          <>
            <XCircle className="h-14 w-14 text-destructive" aria-hidden />
            <h1 className="text-xl font-semibold">Payment could not be verified</h1>
            <p className="text-sm text-muted-foreground" role="alert">
              {verify.error instanceof ApiError
                ? verify.error.message
                : "The payment details are missing or the signature does not match."}
            </p>
          </>
        )}
        <Link href="/store" className="mt-2 text-sm font-medium text-primary hover:underline">
          Back to the store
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
