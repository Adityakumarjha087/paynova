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
import { errorMessage } from "./bank-ui";
import type { DebitCardInfo } from "./bank-types";

export function CardsView() {
  const bank = useBank();
  const cards = useQuery({ queryKey: ["bank-cards", bank.code], queryFn: () => bankApi<DebitCardInfo[]>(bank.code, "/cards") });
  if (cards.isLoading) return <Skeleton className="h-48" />;
  if (cards.isError) return <ErrorState message={errorMessage(cards.error)} onRetry={() => void cards.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Debit cards</h1>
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
        <div className="rounded-xl bg-brand p-4 text-white">
          <div className="flex items-center justify-between">
            <CreditCard className="h-6 w-6" aria-hidden />
            <span className="text-xs uppercase tracking-wide">{card.network}</span>
          </div>
          <p className="mt-6 font-mono text-lg tracking-widest">{card.masked}</p>
          <p className="mt-1 text-xs opacity-80">
            Valid thru {card.expiry} · Linked to {card.account}
          </p>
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
        <label className="flex items-center justify-between text-sm">
          <span>Online transactions</span>
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--primary)]"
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
