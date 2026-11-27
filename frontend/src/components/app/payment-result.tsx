"use client";

import { ArrowRight, Copy, Share2 } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CountUp, MoneyFlow, OutcomeMark, hopsFromEvents, useStagedHops, type FlowStage } from "@/components/motion/payment-anim";
import { Avatar } from "@/components/ui/avatar";
import { dateTime, rupees } from "@/lib/format";
import type { Txn } from "@/lib/types";

const rise = (delay: number) => ({ initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { delay, duration: 0.35, ease: [0.16, 1, 0.3, 1] as const } });

export function PaymentResult({ txn, onDone }: { txn: Txn; onDone?: () => void }) {
  const ok = txn.status === "SUCCESS";
  const reversed = txn.status === "REVERSED";
  const outcome = ok ? "success" : reversed ? "reversed" : "failure";
  const credit = txn.direction === "credit";
  const counterparty = credit ? txn.payer_name : txn.payee_name;
  const copyUtr = () => void navigator.clipboard?.writeText(txn.utr).then(() => toast.success("UTR copied"), () => {});
  return (
    <div className="flex flex-col items-center gap-2 pt-2 text-center" role="status" aria-live="assertive" data-testid="payment-result" data-status={txn.status}>
      <OutcomeMark outcome={outcome} />
      <motion.h2 {...rise(0.3)} className="-mt-4 text-xl font-bold tracking-tight">
        {ok ? "Payment successful" : reversed ? "Payment reversed" : "Payment failed"}
      </motion.h2>
      <motion.p {...rise(0.38)} className={`text-4xl font-extrabold tracking-tight ${ok ? "" : "text-muted-foreground line-through decoration-2"}`}>
        <CountUp value={txn.amount_paise} format={rupees} />
      </motion.p>
      <motion.div {...rise(0.46)} className="flex items-center gap-2 rounded-full border border-border bg-card py-1 pl-1 pr-3 text-sm shadow-sm">
        <Avatar name={counterparty} seed={credit ? txn.payer_vpa : txn.payee_vpa} size="sm" />
        <span>
          {credit ? "From" : "To"} <span className="font-semibold text-foreground">{counterparty}</span>
          {txn.payee_vpa && !credit && <span className="text-muted-foreground"> · {txn.payee_vpa}</span>}
        </span>
      </motion.div>
      {!ok && (
        <motion.p {...rise(0.54)} className={`mt-1 rounded-xl px-3 py-2 text-sm ${reversed ? "bg-warning/10 text-warning" : "bg-destructive/10 text-destructive"}`}>
          <span className="font-mono font-bold">{txn.failure_code}</span>: {txn.failure_reason}
          {reversed && " Any amount debited has been returned to your account."}
        </motion.p>
      )}
      <motion.dl {...rise(0.6)} className="mt-3 w-full space-y-2 rounded-2xl border border-border bg-card p-4 text-left text-sm shadow-[var(--shadow-soft)]">
        <div className="flex items-center justify-between gap-2">
          <dt className="text-muted-foreground">UTR</dt>
          <dd className="flex items-center gap-1.5">
            <span className="font-mono font-semibold" data-testid="utr">{txn.utr}</span>
            <button type="button" onClick={copyUtr} aria-label="Copy UTR" className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Copy className="h-3.5 w-3.5" aria-hidden /></button>
          </dd>
        </div>
        <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Date</dt><dd>{dateTime(txn.created_at)}</dd></div>
        {txn.payer_bank && txn.payee_bank && (
          <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Route</dt><dd className="font-medium">{txn.payer_bank} → PayNova → {txn.payee_bank}</dd></div>
        )}
        {txn.note && <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Note</dt><dd>{txn.note}</dd></div>}
      </motion.dl>
      <motion.div {...rise(0.68)} className="mt-1 flex w-full gap-2">
        <Link href={`/app/txn/${txn.id}`} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-border bg-card py-2.5 text-sm font-semibold shadow-sm hover:bg-muted">
          <Share2 className="h-4 w-4" aria-hidden /> View details
        </Link>
        <Link href="/app" onClick={onDone} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary py-2.5 text-sm font-semibold text-primary-foreground shadow-[var(--shadow-glow)]">
          Done <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </motion.div>
    </div>
  );
}

/** A payment the network rejected before any money moved (insufficient balance, limits...). */
export function PaymentDeclined({ code, message, amountPaise, payeeName, onRetry }: { code: string; message: string; amountPaise: number; payeeName: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 pt-2 text-center" role="alert" data-testid="payment-declined">
      <OutcomeMark outcome="failure" />
      <motion.h2 {...rise(0.3)} className="-mt-4 text-xl font-bold tracking-tight">Payment failed</motion.h2>
      <motion.p {...rise(0.36)} className="text-3xl font-extrabold text-muted-foreground line-through decoration-2">{rupees(amountPaise)}</motion.p>
      <motion.p {...rise(0.42)} className="text-sm text-muted-foreground">to <span className="font-semibold text-foreground">{payeeName}</span> · no money was debited</motion.p>
      <motion.p {...rise(0.5)} className="mt-2 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
        <span className="font-mono font-bold">{code}</span>: {message}
      </motion.p>
      <motion.div {...rise(0.58)} className="mt-3 flex w-full gap-2">
        <Link href="/app" className="flex-1 rounded-xl border border-border bg-card py-2.5 text-sm font-semibold shadow-sm hover:bg-muted">Home</Link>
        <button type="button" onClick={onRetry} className="flex-1 rounded-xl bg-primary py-2.5 text-sm font-semibold text-primary-foreground shadow-[var(--shadow-glow)]">Try again</button>
      </motion.div>
    </div>
  );
}

/**
 * Money travelling through the network while the payment is in flight. Once the response is in,
 * the coin finishes the hops the transaction actually reached (from its status timeline), then
 * `onFinished` reveals the result screen.
 */
export function PaymentProcessing({ txn, declined, amountPaise, payeeName, payerBank, payeeBank, onFinished }: {
  txn: Txn | null;
  declined?: boolean;
  amountPaise: number;
  payeeName: string;
  payerBank?: string;
  payeeBank?: string;
  onFinished: () => void;
}) {
  const done = !!txn || !!declined;
  const target = txn ? hopsFromEvents(txn.status, txn.events) : declined ? 0 : 1;
  const hops = useStagedHops(target);
  const finished = useRef(false);
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setElapsed(true), 700);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (done && hops >= target && elapsed && !finished.current) {
      finished.current = true;
      const t = setTimeout(onFinished, 380);
      return () => clearTimeout(t);
    }
  }, [done, hops, target, elapsed, onFinished]);

  const stages: FlowStage[] = [
    { key: "payer", label: "Your bank", sub: payerBank },
    { key: "switch", label: "PayNova switch" },
    { key: "payee", label: "Payee bank", sub: payeeBank },
  ];
  const state = !txn ? (declined ? "failure" : "running") : txn.status === "SUCCESS" ? (hops >= 3 ? "success" : "running") : txn.status === "REVERSED" ? (hops >= target ? "reversed" : "running") : "failure";
  const caption = ["Contacting your bank…", "Debited · routing through PayNova…", "Crediting the payee bank…", "Completing payment…"][Math.min(hops, 3)];
  return (
    <div className="flex flex-col items-center gap-6 pt-8 text-center" data-testid="payment-processing" aria-busy={!done}>
      <div className="relative flex h-28 w-28 items-center justify-center">
        <motion.span aria-hidden className="absolute inset-0 rounded-full border-4 border-primary/15 border-t-primary" animate={{ rotate: 360 }} transition={{ duration: 1, repeat: Infinity, ease: "linear" }} />
        <motion.span aria-hidden className="absolute inset-3 rounded-full bg-gradient-to-br from-[var(--hero-via)] to-[var(--hero-to)] opacity-90" animate={{ scale: [1, 1.05, 1] }} transition={{ duration: 1.4, repeat: Infinity }} />
        <span className="relative text-lg font-extrabold text-white">{rupees(amountPaise).replace(/\.00$/, "")}</span>
      </div>
      <div>
        <p className="text-lg font-bold">Paying {payeeName}</p>
        <p className="text-sm text-muted-foreground" aria-live="polite">{caption}</p>
      </div>
      <div className="w-full rounded-3xl border border-border bg-card px-2 py-5 shadow-[var(--shadow-soft)]">
        <MoneyFlow stages={stages} reached={hops} state={state} label="Money moving to the payee" />
      </div>
      <p className="text-xs text-muted-foreground">Do not press back or close the app</p>
    </div>
  );
}
