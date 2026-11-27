"use client";

import { Suspense } from "react";
import { BankAuthed } from "@/components/bank/bank-frame";
import { StatementView } from "@/components/bank/statement";

export default function Page() {
  return (
    <BankAuthed>
      <Suspense>
        <StatementView />
      </Suspense>
    </BankAuthed>
  );
}
