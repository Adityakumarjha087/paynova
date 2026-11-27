"use client";

import { BankAuthed } from "@/components/bank/bank-frame";
import { ProfileView } from "@/components/bank/profile";

export default function Page() {
  return (
    <BankAuthed>
      <ProfileView />
    </BankAuthed>
  );
}
