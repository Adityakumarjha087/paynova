import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { initials, relative, rupees } from "@/lib/format";
import type { Txn } from "@/lib/types";
import { cn } from "@/lib/utils";

export function TxnRow({ t }: { t: Txn }) {
  const credit = t.direction === "credit";
  const name = credit ? t.payer_name : t.payee_name;
  return (
    <Link href={`/app/txn/${t.id}`} className="flex items-center gap-3 rounded-lg px-1 py-2.5 hover:bg-muted" data-testid="txn-row">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold">{initials(name)}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{name}</span>
        <span className="block truncate text-xs text-muted-foreground">{t.note || t.type.toLowerCase()} · {relative(t.created_at)}</span>
      </span>
      <span className="text-right">
        <span className={cn("block font-semibold", credit ? "text-success" : "")}>{credit ? "+" : "−"}{rupees(t.amount_paise)}</span>
        {t.status !== "SUCCESS" && <StatusBadge status={t.status} />}
      </span>
    </Link>
  );
}
