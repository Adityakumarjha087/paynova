"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Circle, Printer, RotateCcw, XCircle } from "lucide-react";
import Link from "next/link";
import { use, useState } from "react";
import { toast } from "sonner";
import { BackHeader } from "@/components/app/app-shell";
import { StaggerItem, StaggerList } from "@/components/motion/transitions";
import { StatusBadge } from "@/components/status-badge";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { Label, Select, Textarea } from "@/components/ui/input";
import { ApiError, post, psp } from "@/lib/api";
import { dateTime, rupees } from "@/lib/format";
import type { Txn } from "@/lib/types";

export default function TxnDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const txn = useQuery({ queryKey: ["txns", id], queryFn: () => psp<Txn>(`/transactions/${id}`) });
  const reasons = useQuery({ queryKey: ["dispute-reasons"], queryFn: () => psp<Record<string, string>>("/dispute-reasons") });
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [reason, setReason] = useState("not_received");
  const [desc, setDesc] = useState("");

  if (txn.isLoading) return <div className="space-y-4"><Skeleton className="h-72 rounded-3xl" /><Skeleton className="h-40" /></div>;
  if (txn.isError || !txn.data) return <ErrorState message="Transaction not found" />;
  const t = txn.data;
  const credit = t.direction === "credit";

  const raise = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await psp(`/transactions/${t.id}/dispute`, post({ reason, description: desc }));
      toast.success("Complaint raised. Your bank will review it.");
      setDisputeOpen(false);
      await qc.invalidateQueries({ queryKey: ["txns", id] });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not raise dispute");
    }
  };

  return (
    <div className="space-y-4">
      <BackHeader title="Transaction details">
        <Button variant="ghost" size="sm" onClick={() => window.print()} className="no-print"><Printer className="h-4 w-4" /> Receipt</Button>
      </BackHeader>
      <Card className="relative overflow-hidden p-5 pt-8 text-center" id="receipt">
        <div aria-hidden className="bg-hero absolute inset-x-0 top-0 h-16 opacity-90" />
        <div className="relative flex flex-col items-center">
          <Avatar name={credit ? t.payer_name : t.payee_name} seed={credit ? t.payer_vpa : t.payee_vpa} size="xl" className="ring-4" />
          <p className="mt-2 text-sm text-muted-foreground">{credit ? "Received from" : "Paid to"}</p>
          <p className="text-lg font-bold">{credit ? t.payer_name : t.payee_name}</p>
          <p className="text-sm text-muted-foreground">{credit ? t.payer_vpa : t.payee_vpa}</p>
        </div>
        <p className={`my-3 text-4xl font-extrabold tracking-tight ${credit ? "text-success" : ""}`}>{credit ? "+" : ""}{rupees(t.amount_paise)}</p>
        <StatusBadge status={t.status} />
        {t.failure_reason && <p className="mt-2 text-sm text-destructive">{t.failure_code}: {t.failure_reason}</p>}
        <dl className="mt-5 space-y-2 border-t border-dashed border-border pt-4 text-left text-sm">
          {[
            ["UTR", t.utr],
            ["RRN", t.rrn],
            ["Type", `${t.type} via ${t.channel.toUpperCase()}`],
            ["From", `${t.payer_name ?? "-"} (${t.payer_bank ?? "-"})`],
            ["To", `${t.payee_name ?? "-"} (${t.payee_bank ?? "-"})`],
            ["Note", t.note ?? "-"],
            ["Category", t.category ?? "-"],
            ["Date", dateTime(t.created_at)],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-medium break-all">{v}</dd></div>
          ))}
        </dl>
        <p className="mt-4 text-[10px] text-muted-foreground">PayNova demo receipt — simulated transaction, no real money moved.</p>
      </Card>
      <Card className="p-5">
        <h2 className="mb-4 font-bold">Status timeline</h2>
        <StaggerList as="ol" className="relative space-y-4" aria-label="Status timeline">
          {t.events?.map((e, i) => {
            const bad = ["FAILED", "REVERSED"].includes(e.status);
            const Icon = bad ? XCircle : e.status === "SUCCESS" ? CheckCircle2 : Circle;
            const last = i === (t.events?.length ?? 0) - 1;
            return (
              <StaggerItem as="li" key={i} className="relative flex gap-3">
                {!last && <span aria-hidden className="absolute left-[11px] top-6 h-[calc(100%-4px)] w-0.5 rounded bg-gradient-to-b from-success/60 to-border" />}
                <span className={`relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${bad ? "bg-destructive/15 text-destructive" : "bg-success/15 text-success"}`}>
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                <div>
                  <p className="text-sm font-semibold">{e.status}</p>
                  <p className="text-xs text-muted-foreground">{e.detail} · {new Date(e.at).toLocaleTimeString("en-IN")}</p>
                </div>
              </StaggerItem>
            );
          })}
        </StaggerList>
      </Card>
      <div className="no-print space-y-3">
        {!credit && t.payee_vpa && (
          <Link href={`/app/pay?pa=${encodeURIComponent(t.payee_vpa)}`} className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card py-2 text-sm font-medium hover:bg-muted">
            <RotateCcw className="h-4 w-4" /> Pay again
          </Link>
        )}
        {t.dispute ? (
          <Card className="p-4 text-sm">
            <p className="font-medium">Complaint: <StatusBadge status={t.dispute.status} /></p>
            <p className="text-muted-foreground">{reasons.data?.[t.dispute.reason] ?? t.dispute.reason}</p>
            {t.dispute.resolution_note && <p className="mt-1">Bank note: {t.dispute.resolution_note}</p>}
          </Card>
        ) : (
          !credit && t.status === "SUCCESS" && (
            disputeOpen ? (
              <form onSubmit={raise} className="space-y-3 rounded-xl border border-border bg-card p-4">
                <div className="space-y-1.5">
                  <Label htmlFor="dispute-reason">What went wrong?</Label>
                  <Select id="dispute-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
                    {Object.entries(reasons.data ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="dispute-desc">Details</Label>
                  <Textarea id="dispute-desc" rows={3} maxLength={500} value={desc} onChange={(e) => setDesc(e.target.value)} />
                </div>
                <div className="flex gap-2"><Button type="submit">Submit complaint</Button><Button type="button" variant="ghost" onClick={() => setDisputeOpen(false)}>Cancel</Button></div>
              </form>
            ) : (
              <Button variant="outline" className="w-full" onClick={() => setDisputeOpen(true)}>Raise a dispute</Button>
            )
          )
        )}
      </div>
    </div>
  );
}
