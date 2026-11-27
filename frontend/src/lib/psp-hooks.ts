"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { API_URL, post, psp } from "./api";
import { useSession } from "./session-store";
import type { Collect, Limits, Me, Notification } from "./types";

export function useMe() {
  const session = useSession("psp");
  return useQuery({ queryKey: ["me"], queryFn: () => psp<Me>("/me"), enabled: !!session });
}

export function useLimits() {
  return useQuery({ queryKey: ["limits"], queryFn: () => psp<Limits>("/limits") });
}

export function useNotifications() {
  const session = useSession("psp");
  return useQuery({
    queryKey: ["notifications"],
    queryFn: () => psp<{ unread: number; items: Notification[] }>("/notifications"),
    enabled: !!session,
    refetchInterval: 30_000,
  });
}

export function useCollects() {
  return useQuery({
    queryKey: ["collect"],
    queryFn: () => psp<{ incoming: Collect[]; outgoing: Collect[] }>("/collect"),
  });
}

/** Subscribe to server-sent events with a short-lived ticket and refresh affected queries. */
export function useRealtime() {
  const session = useSession("psp");
  const qc = useQueryClient();
  useEffect(() => {
    if (!session || typeof EventSource === "undefined") return;
    let es: EventSource | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = async () => {
      try {
        const { ticket } = await psp<{ ticket: string }>("/notifications/ticket", post());
        if (closed) return;
        es = new EventSource(`${API_URL}/api/psp/notifications/stream?ticket=${encodeURIComponent(ticket)}`);
        const refresh = () => {
          void qc.invalidateQueries({ queryKey: ["notifications"] });
          void qc.invalidateQueries({ queryKey: ["txns"] });
          void qc.invalidateQueries({ queryKey: ["collect"] });
          void qc.invalidateQueries({ queryKey: ["me"] });
        };
        es.addEventListener("notification", (e) => {
          const data = JSON.parse((e as MessageEvent).data) as { title: string; body: string; kind: string };
          if (data.kind === "payment_received") toast.success(data.title, { description: data.body });
          refresh();
        });
        es.addEventListener("collect_request", () => {
          toast.info("New payment request");
          refresh();
        });
        es.addEventListener("sms", () => {
          void qc.invalidateQueries({ queryKey: ["sms"] });
        });
        es.onerror = () => {
          es?.close();
          if (!closed) retry = setTimeout(connect, 10_000);
        };
      } catch {
        if (!closed) retry = setTimeout(connect, 15_000);
      }
    };
    void connect();
    return () => {
      closed = true;
      es?.close();
      if (retry) clearTimeout(retry);
    };
  }, [session, qc]);
}
