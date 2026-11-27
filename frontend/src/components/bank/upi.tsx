"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { bankApi, post } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { useBank } from "./bank-frame";
import { PageHeader, errorMessage } from "./bank-ui";
import type { UpiLink } from "./bank-types";

export function UpiView() {
  const bank = useBank();
  const qc = useQueryClient();
  const upi = useQuery({ queryKey: ["bank-upi", bank.code], queryFn: () => bankApi<UpiLink[]>(bank.code, "/upi") });
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      bankApi(bank.code, `/accounts/${id}/upi`, post({ enabled })),
    onSuccess: (_, v) => {
      toast.success(v.enabled ? "UPI enabled" : "UPI disabled for this account");
      void qc.invalidateQueries({ queryKey: ["bank-upi", bank.code] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  if (upi.isLoading) return <Skeleton className="h-48" />;
  if (upi.isError) return <ErrorState message={errorMessage(upi.error)} onRetry={() => void upi.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="UPI"
        description="UPI apps linked to your accounts. Disabling UPI blocks all UPI debits and credits."
        icon={<Smartphone className="h-5 w-5" />}
      />
      {upi.data?.map((u) => (
        <Card key={u.account.id}>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="capitalize">{u.account.label}</CardTitle>
                <CardDescription className="font-mono">{u.account.masked_number}</CardDescription>
              </div>
              <label className="flex items-center gap-2 rounded-full border border-border/70 bg-muted/40 px-3 py-1.5 text-sm font-medium">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--primary)]"
                  checked={u.upi_enabled}
                  onChange={(e) => toggle.mutate({ id: u.account.id, enabled: e.target.checked })}
                  aria-label={`UPI enabled for ${u.account.masked_number}`}
                />
                UPI enabled
              </label>
            </div>
          </CardHeader>
          <CardContent>
            {u.apps.length === 0 ? (
              <EmptyState title="No UPI apps linked" />
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {u.apps.map((a, i) => (
                  <li key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/30 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="font-medium">{a.app}</p>
                      <p className="break-all font-mono text-xs text-muted-foreground">{a.vpas.join(", ")}</p>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      Linked {dateTime(a.linked_at)}
                      <Badge tone={a.pin_set ? "success" : "warning"}>{a.pin_set ? "PIN set" : "PIN not set"}</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
