"use client";

import { useQuery } from "@tanstack/react-query";
import { publicApi, request } from "./api";
import { useSession } from "./session-store";

export interface SmsMessage {
  id: string;
  sender: string;
  body: string;
  kind: string;
  status: string;
  created_at: string;
}

export interface SmsInbox {
  mobile: string;
  /** "own": the signed-in user's full inbox. "demo_otp": demo-mode, OTP messages only. */
  scope: "own" | "demo_otp";
  items: SmsMessage[];
}

const SENDERS: Record<string, string> = {
  PAYNVA: "PayNova",
  PNCHKT: "PayNova Checkout",
  "AURB-ALERT": "Aurora Bank",
  "MERB-ALERT": "Meridian Bank",
  "KAVB-ALERT": "Kaveri Co-operative Bank",
};

export function senderName(sender: string): string {
  return SENDERS[sender] ?? sender;
}

/** Pulls the first 4-8 digit code out of an OTP message, for highlighting. */
export function extractOtp(body: string): string | null {
  return /\b(\d{4,8})\b/.exec(body)?.[1] ?? null;
}

export interface SmsThread {
  sender: string;
  name: string;
  messages: SmsMessage[]; // oldest first
  last: SmsMessage;
}

/** Group newest-first messages into per-sender threads, most recent thread first. */
export function groupThreads(items: SmsMessage[]): SmsThread[] {
  const map = new Map<string, SmsMessage[]>();
  for (const m of items) {
    const list = map.get(m.sender) ?? [];
    list.push(m);
    map.set(m.sender, list);
  }
  return [...map.entries()]
    .map(([sender, msgs]) => {
      const sorted = [...msgs].sort((a, b) => a.created_at.localeCompare(b.created_at));
      return { sender, name: senderName(sender), messages: sorted, last: sorted[sorted.length - 1]! };
    })
    .sort((a, b) => b.last.created_at.localeCompare(a.last.created_at));
}

export function fetchInbox(opts: { mobile?: string; authed: boolean }): Promise<SmsInbox> {
  const qs = opts.mobile ? `?mobile=${encodeURIComponent(opts.mobile)}` : "";
  return opts.authed ? request<SmsInbox>("psp", `/api/sms/inbox${qs}`) : publicApi<SmsInbox>(`/api/sms/inbox${qs}`);
}

/** The signed-in PayNova user's own SMS inbox (polled; SSE "sms" events refresh it sooner). */
export function useOwnSms(enabled = true) {
  const session = useSession("psp");
  return useQuery({
    queryKey: ["sms", "own"],
    queryFn: () => fetchInbox({ authed: true }),
    enabled: enabled && !!session,
    refetchInterval: 6_000,
  });
}
