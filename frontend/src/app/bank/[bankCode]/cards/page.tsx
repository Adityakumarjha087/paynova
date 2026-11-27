"use client";

import { BankAuthed } from "@/components/bank/bank-frame";
import { CardsView } from "@/components/bank/cards";

export default function Page() {
  return (
    <BankAuthed>
      <CardsView />
    </BankAuthed>
  );
}
