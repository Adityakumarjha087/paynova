"use client";

import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BadgeCheck, Building2, Phone, ScanLine, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { motion } from "motion/react";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AccountPicker } from "@/components/app/account-picker";
import { BackHeader } from "@/components/app/app-shell";
import { PaymentDeclined, PaymentProcessing, PaymentResult } from "@/components/app/payment-result";
import { StepTransition } from "@/components/motion/transitions";
import { Avatar } from "@/components/ui/avatar";
import { PinPad } from "@/components/pin-pad";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError, newIdempotencyKey, post, psp } from "@/lib/api";
import { IFSC_RE, MOBILE_RE, VPA_RE, rupees, toPaise } from "@/lib/format";
import { useMe } from "@/lib/psp-hooks";
import type { Resolved, Txn } from "@/lib/types";
import { cn } from "@/lib/utils";

type Mode = "vpa" | "mobile" | "account";

function PayInner() {
  const params = useSearchParams();
  const qc = useQueryClient();
  const me = useMe();
  const [mode, setMode] = useState<Mode>((params.get("mode") as Mode) || "vpa");
  const [vpa, setVpa] = useState(params.get("pa") ?? "");
  const [mobile, setMobile] = useState("");
  const [acctNo, setAcctNo] = useState("");
  const [ifsc, setIfsc] = useState("");
  const [payee, setPayee] = useState<Resolved | null>(null);
  const [amount, setAmount] = useState(params.get("am") ?? "");
  const [note, setNote] = useState(params.get("tn") ?? "");
  const orderRef = params.get("tr");
  const fixedAmount = !!params.get("am");
  const [source, setSource] = useState("");
  const [step, setStep] = useState<"payee" | "amount" | "pin" | "processing" | "result" | "declined">("payee");
  const [declined, setDeclined] = useState<{ code: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [txn, setTxn] = useState<Txn | null>(null);
  // One idempotency key per payment attempt: a retried request returns the same transaction.
  const idemKey = useMemo(() => newIdempotencyKey(), [payee, amount]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (me.data && !source) {
      const primary = me.data.linked_accounts.find((l) => l.is_primary) ?? me.data.linked_accounts[0];
      if (primary) setSource(primary.id);
    }
  }, [me.data, source]);

  const payeeRef = () =>
    mode === "vpa" ? { type: "vpa", vpa: vpa.trim().toLowerCase() } : mode === "mobile" ? { type: "mobile", mobile } : { type: "account", account_number: acctNo, ifsc: ifsc.toUpperCase() };

  const verify = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (mode === "vpa" && !VPA_RE.test(vpa.trim().toLowerCase())) return setError("Enter a valid UPI ID like name@paynova");
    if (mode === "mobile" && !MOBILE_RE.test(mobile)) return setError("Enter a valid 10-digit mobile number");
    if (mode === "account" && (!/^\d{9,18}$/.test(acctNo) || !IFSC_RE.test(ifsc.toUpperCase()))) return setError("Enter a valid account number and IFSC");
    setBusy(true);
    try {
      const amt = toPaise(amount);
      const r = await psp<Resolved>(`/resolve${amt ? `?amount=${amt / 100}` : ""}`, post(payeeRef()));
      if (r.is_self) return setError("This is your own UPI ID");
      setPayee(r);
      setStep("amount");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not verify payee");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (params.get("pa") && VPA_RE.test(params.get("pa")!.toLowerCase())) void verify();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toPin = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const paise = toPaise(amount);
    if (!paise) return setError("Enter an amount greater than zero (max 2 decimals)");
    if (source === "wallet") return void submit(null);
    setStep("pin");
  };

  const submit = async (pin: string | null) => {
    setBusy(true);
    setError(null);
    setTxn(null);
    setDeclined(null);
    setStep("processing");
    const paise = toPaise(amount)!;
    try {
      const body = source === "wallet"
        ? { payee: payeeRef(), amount: (paise / 100).toFixed(2), note: note || null, source: "wallet" }
        : { payee: payeeRef(), amount: (paise / 100).toFixed(2), note: note || null, linked_account_id: source, pin, order_ref: orderRef };
      const t = await psp<Txn>("/payments", { ...post(body, { "Idempotency-Key": idemKey }) });
      setTxn(t);
      void qc.invalidateQueries({ queryKey: ["txns"] });
      void qc.invalidateQueries({ queryKey: ["me"] });
      void qc.invalidateQueries({ queryKey: ["limits"] });
    } catch (err) {
      if (err instanceof ApiError && ["ZM", "Z6", "ZN"].includes(err.code)) {
        const left = (err.details as { attempts_remaining?: number } | undefined)?.attempts_remaining;
        setError(err.message + (left !== undefined ? ` (${left} attempt${left === 1 ? "" : "s"} left)` : ""));
        setStep(err.code === "ZM" ? "pin" : "amount");
      } else {
        // Rejected before money moved: show the failure animation with the reason.
        setDeclined(err instanceof ApiError ? { code: err.code, message: err.message } : { code: "ERR", message: "Payment could not be completed" });
      }
    } finally {
      setBusy(false);
    }
  };

  const finishProcessing = useCallback(() => setStep((s) => (s === "processing" ? (declined ? "declined" : "result") : s)), [declined]);
  const acct = me.data?.linked_accounts.find((l) => l.id === source);

  if (step === "result" && txn) return <PaymentResult txn={txn} />;
  if (step === "declined" && declined && payee)
    return <PaymentDeclined code={declined.code} message={declined.message} amountPaise={toPaise(amount) ?? 0} payeeName={payee.name} onRetry={() => { setDeclined(null); setStep("amount"); }} />;
  if (step === "processing" && payee)
    return (
      <PaymentProcessing
        txn={txn}
        declined={!!declined}
        amountPaise={toPaise(amount) ?? 0}
        payeeName={payee.name}
        payerBank={source === "wallet" ? "PayNova Balance" : acct?.account.bank_name}
        payeeBank={payee.bank_code}
        onFinished={finishProcessing}
      />
    );

  if (step === "pin" && payee) {
    return (
      <StepTransition step="pin" className="pt-2">
        <div className="mb-6 flex flex-col items-center text-center">
          <Avatar name={payee.name} seed={payee.vpa} size="lg" />
          <p className="mt-2 text-sm text-muted-foreground">Paying <span className="font-semibold text-foreground">{payee.name}</span></p>
          <p className="text-4xl font-extrabold tracking-tight">{rupees(toPaise(amount) ?? 0)}</p>
          <p className="mt-1 rounded-full bg-muted px-3 py-0.5 text-xs text-muted-foreground">{acct?.account.bank_name} {acct?.account.masked_number}</p>
        </div>
        <PinPad title="Enter UPI PIN" subtitle="Your PIN is never stored or shared" busy={busy} error={error} onSubmit={submit} onCancel={() => { setError(null); setStep("amount"); }} />
      </StepTransition>
    );
  }

  return (
    <div>
      <BackHeader title="Send money">
        <Link href="/app/scan" className="flex items-center gap-1 text-sm text-primary"><ScanLine className="h-4 w-4" /> Scan</Link>
      </BackHeader>
      <StepTransition step={step}>
      {step === "payee" && (
        <form onSubmit={verify} className="space-y-4">
          <div role="tablist" aria-label="Pay to" className="grid grid-cols-3 gap-1 rounded-2xl bg-muted p-1 text-sm">
            {([["vpa", "UPI ID", BadgeCheck], ["mobile", "Mobile", Phone], ["account", "Bank A/c", Building2]] as const).map(([m, label, Icon]) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setError(null); }}
                className={cn("relative flex items-center justify-center gap-1 rounded-xl py-2.5 transition-colors", mode === m ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground")}>
                {mode === m && <motion.span layoutId="pay-mode" className="absolute inset-0 rounded-xl bg-card shadow-sm" transition={{ type: "spring", stiffness: 500, damping: 35 }} />}
                <span className="relative flex items-center gap-1">
                <Icon className="h-4 w-4" aria-hidden /> {label}
                </span>
              </button>
            ))}
          </div>
          {mode === "vpa" && (
            <div className="space-y-1.5">
              <Label htmlFor="payee-vpa">UPI ID</Label>
              <Input id="payee-vpa" value={vpa} onChange={(e) => setVpa(e.target.value)} placeholder="name@paynova" autoCapitalize="none" autoComplete="off" />
            </div>
          )}
          {mode === "mobile" && (
            <div className="space-y-1.5">
              <Label htmlFor="payee-mobile">Mobile number</Label>
              <Input id="payee-mobile" inputMode="numeric" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ""))} />
            </div>
          )}
          {mode === "account" && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="payee-account">Account number</Label>
                <Input id="payee-account" inputMode="numeric" value={acctNo} onChange={(e) => setAcctNo(e.target.value.replace(/\D/g, ""))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="payee-ifsc">IFSC</Label>
                <Input id="payee-ifsc" value={ifsc} onChange={(e) => setIfsc(e.target.value.toUpperCase())} placeholder="AURB0001234" maxLength={11} />
              </div>
            </>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? "Verifying…" : "Verify payee"}</Button>
        </form>
      )}
      {step === "amount" && payee && me.data && (
        <form onSubmit={toPin} className="space-y-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="relative flex items-center gap-3 overflow-hidden rounded-2xl border border-success/30 bg-gradient-to-br from-success/10 via-card to-card p-4 shadow-[var(--shadow-soft)]"
            data-testid="verified-payee"
          >
            <span className="relative">
              <Avatar name={payee.name} seed={payee.vpa} size="lg" />
              <motion.span
                className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-success text-white ring-2 ring-card"
                initial={{ scale: 0, rotate: -90 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: "spring", stiffness: 500, damping: 18, delay: 0.15 }}
              >
                <svg viewBox="0 0 24 24" className="h-3 w-3" aria-hidden>
                  <motion.path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.3, duration: 0.3 }} />
                </svg>
              </motion.span>
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1 font-bold">{payee.name} <BadgeCheck className="h-4 w-4 text-success" aria-label="Verified name" /></p>
              <p className="truncate text-sm text-muted-foreground">{payee.vpa ?? `${payee.masked_account} · ${payee.bank_code}`}</p>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-success">Name verified by bank</p>
            </div>
            <button type="button" className="rounded-lg px-2 py-1 text-sm font-semibold text-primary hover:bg-primary/10" onClick={() => { setPayee(null); setStep("payee"); }}>Change</button>
          </motion.div>
          {payee.blocked && (
            <p className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"><ShieldAlert className="h-4 w-4" /> You have blocked this payee. Unblock it in Profile to pay.</p>
          )}
          {payee.risk.level !== "low" && (
            <div role="alert" className={cn("rounded-lg p-3 text-sm", payee.risk.level === "high" ? "bg-destructive/10 text-destructive" : "bg-warning/10 text-warning")}>
              <p className="flex items-center gap-1 font-medium"><AlertTriangle className="h-4 w-4" /> {payee.risk.level === "high" ? "High-risk payment" : "Check before you pay"}</p>
              <ul className="mt-1 list-disc pl-5">{payee.risk.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="amount">Amount (₹)</Label>
            <Input id="amount" inputMode="decimal" className="h-16 text-center text-3xl font-extrabold tracking-tight" value={amount} readOnly={fixedAmount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder="0" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="note">Note (optional)</Label>
            <Input id="note" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lunch, rent, gift…" />
          </div>
          {me.data.linked_accounts.length === 0 ? (
            <p className="text-sm">No bank account linked. <Link className="text-primary underline" href="/app/link">Link one</Link></p>
          ) : (
            <AccountPicker me={me.data} value={source} onChange={setSource} allowWallet={!orderRef} />
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" size="lg" className="w-full" disabled={busy || payee.blocked || !source}>
            {source === "wallet" ? (busy ? "Paying…" : "Pay from PayNova Balance") : "Proceed to pay"}
          </Button>
        </form>
      )}
      </StepTransition>
    </div>
  );
}

export default function PayPage() {
  return (
    <Suspense>
      <PayInner />
    </Suspense>
  );
}
