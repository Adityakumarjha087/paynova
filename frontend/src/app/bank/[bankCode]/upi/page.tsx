"use client";

import { BankAuthed } from "@/components/bank/bank-frame";
import { UpiView } from "@/components/bank/upi";

export default function Page() {
  return (
    <BankAuthed>
      <UpiView />
    </BankAuthed>
  );
}
