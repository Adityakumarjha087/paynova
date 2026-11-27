"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/input";
import { bankApi, patch, post } from "@/lib/api";
import { paiseToInput, rupees } from "@/lib/format";
import { useBank } from "./bank-frame";
import { BankEmblem, BankMotif, PageHeader, errorMessage } from "./bank-ui";
import type { DebitCardInfo } from "./bank-types";

export function CardsView() {
  const bank = useBank();
  const cards = useQuery({ queryKey: ["bank-cards", bank.code], queryFn: () => bankApi<DebitCardInfo[]>(bank.code, "/cards") });
  if (cards.isLoading) return <Skeleton className="h-48" />;
  if (cards.isError) return <ErrorState message={errorMessage(cards.error)} onRetry={() => void cards.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Debit cards" description="Block, unblock and set limits on your simulated cards." icon={<CreditCard className="h-5 w-5" />} />
      {cards.data?.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {cards.data.map((c) => (
            <CardTile key={c.id} card={c} />
          ))}
        </div>
      ) : (
        <EmptyState title="No cards" />
      )}
    </div>
  );
}

function CardTile({ card }: { card: DebitCardInfo }) {
  const bank = useBank();
  const qc = useQueryClient();
  const [atm, setAtm] = useState(paiseToInput(card.atm_limit_paise));
  const [pos, setPos] = useState(paiseToInput(card.pos_limit_paise));
  const refresh = () => void qc.invalidateQueries({ queryKey: ["bank-cards", bank.code] });
  const toggle = useMutation({
    mutationFn: () => bankApi(bank.code, `/cards/${card.id}/${card.status === "active" ? "block" : "unblock"}`, post()),
    onSuccess: () => {
      toast.success(card.status === "active" ? "Card blocked" : "Card unblocked");
      refresh();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => bankApi(bank.code, `/cards/${card.id}`, patch(body)),
    onSuccess: () => {
      toast.success("Card settings saved");
      refresh();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Card>
      <CardHeader>
        <div className="bg-hero relative isolate aspect-[1.586] w-full max-w-sm overflow-hidden rounded-2xl p-5 text-white shadow-[var(--shadow-lift)]">
          <BankMotif theme={bank.theme} className="-bottom-16 -right-12 -z-10 h-56 w-56" />
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-sm font-bold">
              <BankEmblem theme={bank.theme} onDark className="h-7 w-7" /> {bank.short_name}
            </span>
            <span className="text-xs font-bold uppercase tracking-widest">{card.network}</span>
          </div>
          <span aria-hidden className="mt-5 block h-8 w-11 rounded-md bg-gradient-to-br from-[#f7e7a1] via-[#e2c25e] to-[#b8902a] shadow-inner" />
          <p className="mt-3 font-mono text-lg tracking-[0.18em] sm:text-xl">{card.masked}</p>
          <p className="mt-1 text-xs text-white/80">
            Valid thru {card.expiry} · Linked to {card.account}
          </p>
          {card.status !== "active" && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-sm font-bold uppercase tracking-widest backdrop-blur-[2px]">
              Blocked
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <StatusBadge status={card.status} />
          <Button variant={card.status === "active" ? "destructive" : "default"} size="sm" onClick={() => toggle.mutate()} disabled={toggle.isPending}>
            {card.status === "active" ? "Block card" : "Unblock card"}
          </Button>
        </div>
        <form
          className="grid grid-cols-2 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ atm_limit: atm, pos_limit: pos });
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`atm-${card.id}`}>ATM limit (₹)</Label>
            <Input id={`atm-${card.id}`} inputMode="decimal" value={atm} onChange={(e) => setAtm(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`pos-${card.id}`}>Shopping limit (₹)</Label>
            <Input id={`pos-${card.id}`} inputMode="decimal" value={pos} onChange={(e) => setPos(e.target.value)} />
          </div>
          <Button type="submit" variant="outline" size="sm" className="col-span-2" disabled={save.isPending}>
            Save limits
          </Button>
        </form>
        <label className="flex items-center justify-between rounded-xl border border-border/70 bg-muted/30 px-3 py-2.5 text-sm font-medium">
          <span>Online transactions</span>
          <input
            type="checkbox"
            className="h-5 w-5 accent-[var(--primary)]"
            checked={card.online_enabled}
            onChange={(e) => save.mutate({ online_enabled: e.target.checked })}
            aria-label="Online transactions"
          />
        </label>
        <p className="text-xs text-muted-foreground">
          Current limits: ATM {rupees(card.atm_limit_paise)} · Shopping {rupees(card.pos_limit_paise)}
        </p>
      </CardContent>
    </Card>
  );
}
