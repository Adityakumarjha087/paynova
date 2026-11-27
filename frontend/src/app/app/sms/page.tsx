"use client";

import { ShieldCheck } from "lucide-react";
import { BackHeader } from "@/components/app/app-shell";
import { PhoneInbox } from "@/components/sms/phone-inbox";
import { ErrorState } from "@/components/ui/feedback";
import { useMe } from "@/lib/psp-hooks";
import { useOwnSms } from "@/lib/sms";

export default function SmsPage() {
  const me = useMe();
  const inbox = useOwnSms();
  return (
    <div className="space-y-4">
      <BackHeader title="Demo phone" />
      <p className="flex gap-2 rounded-2xl bg-primary/10 p-3 text-xs text-foreground/80">
        <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <span>SMS sent to your number: OTPs, bank debit/credit alerts, payment requests and checkout receipts. Simulated — nothing leaves this demo.</span>
      </p>
      {inbox.isError ? (
        <ErrorState message="Could not load your messages" onRetry={() => void inbox.refetch()} />
      ) : (
        <PhoneInbox items={inbox.data?.items ?? []} loading={inbox.isLoading} mobile={me.data?.mobile} />
      )}
    </div>
  );
}
