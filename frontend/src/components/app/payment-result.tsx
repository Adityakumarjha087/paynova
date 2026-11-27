"use client";

import Link from "next/link";
import { rupees, dateTime } from "@/lib/format";
import type { Txn } from "@/lib/types";

export function PaymentResult({ txn, onDone }: { txn: Txn; onDone?: () => void }) {
  const ok = txn.status === "SUCCESS";
  const reversed = txn.status === "REVERSED";
  return (
    <div className="flex flex-col items-center gap-3 pt-6 text-center" role="status" aria-live="assertive" data-testid="payment-result">
      <div className={`flex h-20 w-20 items-center justify-center rounded-full animate-pop ${ok ? "bg-success/15" : "bg-destructive/15"}`}>
        <svg viewBox="0 0 24 24" className={`h-12 w-12 ${ok ? "text-success" : "text-destructive"}`} aria-hidden>
          {ok ? (
            <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="animate-draw" />
          ) : (
            <path d="M7 7l10 10M17 7L7 17" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="animate-draw" />
          )}
        </svg>
      </div>
      <h2 className="text-xl font-semibold">{ok ? "Payment successful" : reversed ? "Payment reversed" : "Payment failed"}</h2>
      <p className="text-3xl font-bold">{rupees(txn.amount_paise)}</p>
      <p className="text-sm text-muted-foreground">
        {txn.direction === "credit" ? "From" : "To"} <span className="font-medium text-foreground">{txn.direction === "credit" ? txn.payer_name : txn.payee_name}</span>
        {txn.payee_vpa && txn.direction !== "credit" && <> · {txn.payee_vpa}</>}
      </p>
      {!ok && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {txn.failure_code}: {txn.failure_reason}
          {reversed && " Any amount debited has been returned to your account."}
        </p>
      )}
      <dl className="mt-2 w-full space-y-1 rounded-xl border border-border bg-card p-4 text-left text-sm">
        <div className="flex justify-between"><dt className="text-muted-foreground">UTR</dt><dd className="font-mono" data-testid="utr">{txn.utr}</dd></div>
        <div className="flex justify-between"><dt className="text-muted-foreground">Date</dt><dd>{dateTime(txn.created_at)}</dd></div>
        {txn.note && <div className="flex justify-between"><dt className="text-muted-foreground">Note</dt><dd>{txn.note}</dd></div>}
      </dl>
      <div className="flex w-full gap-2">
        <Link href={`/app/txn/${txn.id}`} className="flex-1 rounded-lg border border-border bg-card py-2 text-sm font-medium hover:bg-muted">View details</Link>
        <Link href="/app" onClick={onDone} className="flex-1 rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground">Done</Link>
      </div>
    </div>
  );
}
