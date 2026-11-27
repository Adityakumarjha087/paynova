"use client";

import { MessageSquareText, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { senderName, useOwnSms, type SmsMessage } from "@/lib/sms";

/** A phone-style SMS notification banner. Purely presentational so it can be tested alone. */
export function SmsToast({ message, onClose, href = "/app/sms" }: { message: SmsMessage; onClose: () => void; href?: string }) {
  return (
    <motion.div
      role="status"
      aria-live="polite"
      data-testid="sms-toast"
      initial={{ y: -90, opacity: 0, scale: 0.96 }}
      animate={{ y: 0, opacity: 1, scale: 1 }}
      exit={{ y: -90, opacity: 0 }}
      transition={{ type: "spring", stiffness: 380, damping: 30 }}
      className="pointer-events-auto relative w-full overflow-hidden rounded-[1.4rem] border border-white/40 bg-white/85 p-3 pr-9 text-left text-[#0d1f1b] shadow-[0_18px_40px_-12px_rgb(0_0_0/0.35)] backdrop-blur-xl dark:border-white/10 dark:bg-[#1b2624]/90 dark:text-[#e6f0ed]"
    >
      <Link href={href} className="flex gap-3 rounded-xl" onClick={onClose}>
        <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-white shadow-sm">
          <MessageSquareText className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2 text-[11px] uppercase tracking-wide opacity-70">
            <span>Messages · demo phone</span>
            <span>now</span>
          </span>
          <span className="block truncate text-sm font-bold">
            {message.sender} <span className="font-medium opacity-70">· {senderName(message.sender)}</span>
          </span>
          <span className="line-clamp-2 text-[13px] leading-snug opacity-90">{message.body}</span>
        </span>
      </Link>
      <button type="button" onClick={onClose} aria-label="Dismiss SMS notification" className="absolute right-2 top-2 rounded-full p-1 opacity-60 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10">
        <X className="h-4 w-4" aria-hidden />
      </button>
    </motion.div>
  );
}

/**
 * Watches the signed-in user's demo SMS inbox and slides a notification in for each new
 * message (messages that existed when the page loaded are not announced).
 */
export function SmsToaster() {
  const inbox = useOwnSms();
  const seen = useRef<Set<string> | null>(null);
  const [queue, setQueue] = useState<SmsMessage[]>([]);

  useEffect(() => {
    const items = inbox.data?.items;
    if (!items) return;
    if (seen.current === null) {
      seen.current = new Set(items.map((m) => m.id));
      return;
    }
    const fresh = items.filter((m) => !seen.current!.has(m.id));
    if (!fresh.length) return;
    fresh.forEach((m) => seen.current!.add(m.id));
    setQueue((q) => [...q, ...fresh.reverse()].slice(-3));
  }, [inbox.data]);

  const current = queue[0];
  useEffect(() => {
    if (!current) return;
    const t = setTimeout(() => setQueue((q) => q.slice(1)), 6500);
    return () => clearTimeout(t);
  }, [current]);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-10 z-50 mx-auto w-full max-w-md px-3">
      <AnimatePresence>{current && <SmsToast key={current.id} message={current} onClose={() => setQueue((q) => q.slice(1))} />}</AnimatePresence>
    </div>
  );
}
