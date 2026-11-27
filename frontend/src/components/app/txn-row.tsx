import {
  ArrowDownLeft,
  ArrowLeftRight,
  Car,
  Clapperboard,
  HeartPulse,
  ReceiptText,
  ShoppingBag,
  ShoppingBasket,
  UtensilsCrossed,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { Avatar } from "@/components/ui/avatar";
import { relative, rupees } from "@/lib/format";
import type { Txn } from "@/lib/types";
import { cn } from "@/lib/utils";

const CATEGORY: Record<string, { icon: LucideIcon; tone: string }> = {
  food: { icon: UtensilsCrossed, tone: "bg-orange-500" },
  groceries: { icon: ShoppingBasket, tone: "bg-lime-600" },
  travel: { icon: Car, tone: "bg-sky-500" },
  bills: { icon: ReceiptText, tone: "bg-violet-500" },
  shopping: { icon: ShoppingBag, tone: "bg-pink-500" },
  entertainment: { icon: Clapperboard, tone: "bg-fuchsia-500" },
  health: { icon: HeartPulse, tone: "bg-rose-500" },
  wallet: { icon: Wallet, tone: "bg-amber-500" },
  transfer: { icon: ArrowLeftRight, tone: "bg-teal-600" },
};

export function TxnRow({ t }: { t: Txn }) {
  const credit = t.direction === "credit";
  const name = credit ? t.payer_name : t.payee_name;
  const cat = credit ? { icon: ArrowDownLeft, tone: "bg-success" } : t.category ? CATEGORY[t.category] : undefined;
  const CatIcon = cat?.icon;
  const bad = t.status === "FAILED" || t.status === "REVERSED";
  return (
    <Link href={`/app/txn/${t.id}`} className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition hover:bg-muted/70" data-testid="txn-row">
      <span className="relative">
        <Avatar name={name} seed={credit ? t.payer_vpa : t.payee_vpa} />
        {CatIcon && (
          <span aria-hidden className={cn("absolute -bottom-0.5 -right-1 flex h-4.5 w-4.5 items-center justify-center rounded-full text-white ring-2 ring-card", cat!.tone)}>
            <CatIcon className="h-2.5 w-2.5" />
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {t.note || (t.category ?? t.type.toLowerCase())} · {relative(t.created_at)}
        </span>
      </span>
      <span className="text-right">
        <span className={cn("block text-sm font-bold tabular-nums", bad ? "text-muted-foreground line-through" : credit ? "text-success" : "text-foreground")}>
          {credit ? "+" : "−"}
          {rupees(t.amount_paise)}
        </span>
        {t.status !== "SUCCESS" && <StatusBadge status={t.status} />}
      </span>
    </Link>
  );
}
