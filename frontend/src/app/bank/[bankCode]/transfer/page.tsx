"use client";

import { BankAuthed } from "@/components/bank/bank-frame";
import { TransferView } from "@/components/bank/transfer";

export default function Page() {
  return (
    <BankAuthed>
      <TransferView />
    </BankAuthed>
  );
}
