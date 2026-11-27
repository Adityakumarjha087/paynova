"use client";

import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { CheckoutClient } from "@/components/checkout/checkout-client";
import { Spinner } from "@/components/ui/feedback";

function CheckoutPage() {
  const params = useParams<{ orderId: string }>();
  const search = useSearchParams();
  return (
    <CheckoutClient
      orderId={decodeURIComponent(params.orderId)}
      keyId={search.get("key_id")}
      callbackUrl={search.get("callback_url")}
    />
  );
}

export default function Page() {
  return (
    <Suspense fallback={<div className="p-10 text-center"><Spinner /></div>}>
      <CheckoutPage />
    </Suspense>
  );
}
