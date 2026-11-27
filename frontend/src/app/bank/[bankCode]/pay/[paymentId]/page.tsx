"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { BankAuthed } from "@/components/bank/bank-frame";
import { NetbankingApproval } from "@/components/bank/pay";

export default function Page() {
  const { paymentId } = useParams<{ paymentId: string }>();
  return (
    <BankAuthed>
      <Suspense>
        <NetbankingApproval paymentId={paymentId} />
      </Suspense>
    </BankAuthed>
  );
}
