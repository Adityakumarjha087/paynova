"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Landmark } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { BackHeader } from "@/components/app/app-shell";
import { SetPinFlow } from "@/components/app/set-pin-flow";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { ApiError, post, psp } from "@/lib/api";
import type { Account, Bank, LinkedAccount } from "@/lib/types";

export default function LinkBank() {
  const qc = useQueryClient();
  const [bank, setBank] = useState<Bank | null>(null);
  const [linked, setLinked] = useState<LinkedAccount | null>(null);
  const [done, setDone] = useState(false);
  const banks = useQuery({ queryKey: ["banks"], queryFn: () => psp<Bank[]>("/banks") });
  const accounts = useQuery({
    queryKey: ["discover", bank?.code],
    queryFn: () => psp<Account[]>(`/banks/${bank!.code}/discover`),
    enabled: !!bank,
  });

  const link = async (acct: Account) => {
    try {
      const la = await psp<LinkedAccount>("/linked-accounts", post({ account_id: acct.id }));
      await qc.invalidateQueries({ queryKey: ["me"] });
      if (la.pin_set) {
        toast.success("Account linked");
        setDone(true);
      } else setLinked(la);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not link account");
    }
  };

  if (done) {
    return (
      <div className="flex flex-col items-center gap-4 pt-10 text-center">
        <CheckCircle2 className="h-14 w-14 text-success animate-pop" />
        <h1 className="text-xl font-semibold">You are ready to pay</h1>
        <p className="text-sm text-muted-foreground">Your bank account is linked and the UPI PIN is set.</p>
        <div className="flex gap-2">
          <Link href="/app" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Go to home</Link>
          <Button variant="outline" onClick={() => { setDone(false); setBank(null); setLinked(null); }}>Link another</Button>
        </div>
      </div>
    );
  }

  if (linked) {
    return (
      <div>
        <BackHeader title="Set UPI PIN" />
        <SetPinFlow linkedId={linked.id} bankName={`${linked.account.bank_name} ${linked.account.masked_number}`} onDone={async () => { await qc.invalidateQueries({ queryKey: ["me"] }); setDone(true); }} />
      </div>
    );
  }

  return (
    <div>
      <BackHeader title={bank ? `Accounts at ${bank.short_name}` : "Link a bank account"} />
      {!bank && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">We will look for accounts registered to your mobile number.</p>
          {banks.isLoading && <Skeleton className="h-16" />}
          {banks.data?.map((b) => (
            <button key={b.code} type="button" onClick={() => setBank(b)} className="flex w-full items-center gap-3 rounded-xl border border-border bg-card p-4 text-left hover:border-primary">
              <Landmark className="h-5 w-5 text-primary" aria-hidden />
              <span className="font-medium">{b.name}</span>
            </button>
          ))}
        </div>
      )}
      {bank && (
        <div className="space-y-3">
          {accounts.isLoading && <Skeleton className="h-20" />}
          {accounts.isError && <ErrorState message="Could not reach the bank" onRetry={() => accounts.refetch()} />}
          {accounts.data?.length === 0 && (
            <EmptyState title="No accounts found" description={`${bank.name} has no accounts registered to your mobile number.`} action={<Button variant="outline" onClick={() => setBank(null)}>Choose another bank</Button>} />
          )}
          {accounts.data?.map((a) => (
            <Card key={a.id} className="flex items-center justify-between p-4">
              <div>
                <p className="font-medium">{a.label}</p>
                <p className="text-sm text-muted-foreground">{a.masked_number} · {a.ifsc}</p>
              </div>
              {a.linked ? <span className="text-sm text-success">Linked</span> : <Button onClick={() => link(a)}>Link {a.masked_number}</Button>}
            </Card>
          ))}
          <Button variant="ghost" onClick={() => setBank(null)}>← All banks</Button>
        </div>
      )}
    </div>
  );
}
