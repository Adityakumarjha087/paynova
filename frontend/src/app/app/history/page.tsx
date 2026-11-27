"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useState } from "react";
import { BackHeader } from "@/components/app/app-shell";
import { TxnRow } from "@/components/app/txn-row";
import { StaggerItem, StaggerList } from "@/components/motion/transitions";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input, Label, Select } from "@/components/ui/input";
import { psp } from "@/lib/api";
import type { Txn } from "@/lib/types";

const PAGE = 20;

export default function History() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [direction, setDirection] = useState("");
  const [category, setCategory] = useState("");
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  if (direction) params.set("direction", direction);
  if (category) params.set("category", category);
  const query = useInfiniteQuery({
    queryKey: ["txns", "history", q, status, direction, category],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => psp<{ total: number; items: Txn[] }>(`/transactions?${params.toString()}&limit=${PAGE}&offset=${pageParam}`),
    getNextPageParam: (last, pages) => (pages.length * PAGE < last.total ? pages.length * PAGE : undefined),
  });
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div>
      <BackHeader title="Transaction history" />
      <div className="space-y-3">
        <div className="relative">
          <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Label htmlFor="search" className="sr-only">Search transactions</Label>
          <Input id="search" className="pl-9" placeholder="Search name, UPI ID, note or UTR" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <Label htmlFor="f-status" className="sr-only">Status</Label>
            <Select id="f-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All status</option><option value="success">Success</option><option value="failed">Failed</option><option value="reversed">Reversed</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="f-direction" className="sr-only">Direction</Label>
            <Select id="f-direction" value={direction} onChange={(e) => setDirection(e.target.value)}>
              <option value="">Sent & received</option><option value="debit">Sent</option><option value="credit">Received</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="f-category" className="sr-only">Category</Label>
            <Select id="f-category" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {["food", "groceries", "travel", "bills", "shopping", "entertainment", "health", "transfer", "wallet"].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </div>
        </div>
        {query.isLoading && <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>}
        {query.isError && <ErrorState message="Could not load transactions" onRetry={() => query.refetch()} />}
        {query.isSuccess && items.length === 0 && <EmptyState title="No matching transactions" />}
        {items.length > 0 && (
          <Card className="px-2 py-1">
            <StaggerList className="divide-y divide-border/70">{items.map((t) => <StaggerItem key={t.id}><TxnRow t={t} /></StaggerItem>)}</StaggerList>
          </Card>
        )}
        {query.hasNextPage && (
          <Button variant="outline" className="w-full" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>
            {query.isFetchingNextPage ? "Loading…" : "Load more"}
          </Button>
        )}
      </div>
    </div>
  );
}
