"use client";

import { BankAuthed } from "@/components/bank/bank-frame";
import { BankDashboard } from "@/components/bank/dashboard";

export default function BankHome() {
  return (
    <BankAuthed>
      <BankDashboard />
    </BankAuthed>
  );
}
