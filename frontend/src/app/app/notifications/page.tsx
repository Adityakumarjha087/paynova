"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect } from "react";
import { BackHeader } from "@/components/app/app-shell";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { post, psp } from "@/lib/api";
import { relative } from "@/lib/format";
import { useNotifications } from "@/lib/psp-hooks";
import { cn } from "@/lib/utils";

export default function Notifications() {
  const qc = useQueryClient();
  const notes = useNotifications();
  useEffect(() => {
    if (notes.data?.unread) {
      const t = setTimeout(() => psp("/notifications/read", post()).then(() => qc.invalidateQueries({ queryKey: ["notifications"] })), 1500);
      return () => clearTimeout(t);
    }
  }, [notes.data?.unread, qc]);
  return (
    <div>
      <BackHeader title="Notifications" />
      {notes.isLoading && <Skeleton className="h-24" />}
      {notes.data?.items.length === 0 && <EmptyState title="You're all caught up" />}
      <ul className="space-y-2">
        {notes.data?.items.map((n) => (
          <li key={n.id}>
            <Link href={n.link ?? "/app"} className={cn("block rounded-xl border p-3 text-sm", n.read ? "border-border bg-card" : "border-primary/40 bg-primary/5")}>
              <p className="font-medium">{n.title}</p>
              <p className="text-muted-foreground">{n.body}</p>
              <p className="mt-1 text-xs text-muted-foreground">{relative(n.created_at)}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
