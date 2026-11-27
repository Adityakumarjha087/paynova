"use client";

import { ChevronLeft, Copy, Signal, Wifi } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { avatarColors } from "@/components/ui/avatar";
import { extractOtp, groupThreads, type SmsMessage, type SmsThread } from "@/lib/sms";
import { cn } from "@/lib/utils";

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return "Today";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function SenderBadge({ sender, size = 40 }: { sender: string; size?: number }) {
  const [a, b] = avatarColors(sender);
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center rounded-full text-[11px] font-black text-white" style={{ width: size, height: size, backgroundImage: `linear-gradient(135deg, ${a}, ${b})` }}>
      {sender.slice(0, 2)}
    </span>
  );
}

function Body({ m }: { m: SmsMessage }) {
  const otp = m.kind === "otp" ? extractOtp(m.body) : null;
  if (!otp) return <>{m.body}</>;
  const [before, ...rest] = m.body.split(otp);
  return (
    <>
      {before}
      <mark className="rounded bg-amber-200 px-1 font-mono font-bold text-[#3a2400]">{otp}</mark>
      {rest.join(otp)}
    </>
  );
}

function ThreadView({ thread, onBack }: { thread: SmsThread; onBack: () => void }) {
  const list = useRef<HTMLOListElement>(null);
  // Like a messaging app: open at the newest message.
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.messages.length]);
  return (
    <motion.div key="thread" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={{ duration: 0.2 }} className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-black/5 px-2 py-2 dark:border-white/10">
        <button type="button" onClick={onBack} aria-label="Back to all messages" className="rounded-full p-1.5 text-teal-700 hover:bg-black/5 dark:text-teal-300 dark:hover:bg-white/10">
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </button>
        <SenderBadge sender={thread.sender} size={32} />
        <div className="min-w-0">
          <p className="truncate text-sm font-bold">{thread.sender}</p>
          <p className="truncate text-[11px] opacity-60">{thread.name} · demo sender</p>
        </div>
      </div>
      <ol ref={list} className="flex-1 space-y-2 overflow-y-auto px-3 py-3" aria-label={`Messages from ${thread.sender}`}>
        {thread.messages.map((m, i) => {
          const otp = m.kind === "otp" ? extractOtp(m.body) : null;
          const showDay = i === 0 || dayLabel(thread.messages[i - 1]!.created_at) !== dayLabel(m.created_at);
          return (
            <li key={m.id} data-testid="sms-message">
              {showDay && <p className="my-2 text-center text-[10px] font-semibold uppercase tracking-wide opacity-50">{dayLabel(m.created_at)}</p>}
              <div className="max-w-[88%] rounded-2xl rounded-bl-md bg-[#e9eeec] px-3 py-2 text-[13px] leading-snug text-[#10201c] dark:bg-[#22302d] dark:text-[#e6f0ed]">
                <Body m={m} />
                <div className="mt-1 flex items-center justify-between gap-2 text-[10px] opacity-60">
                  <span>{clock(m.created_at)}{m.status === "failed" ? " · not delivered" : ""}</span>
                  {otp && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-semibold hover:bg-black/5 dark:hover:bg-white/10"
                      onClick={() => {
                        void navigator.clipboard?.writeText(otp).then(() => toast.success("Code copied"), () => {});
                      }}
                      aria-label={`Copy code ${otp}`}
                    >
                      <Copy className="h-3 w-3" aria-hidden /> Copy
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </motion.div>
  );
}

/** A phone mockup running a tiny Messages app over the demo SMS inbox. */
export function PhoneInbox({
  items,
  loading,
  mobile,
  footer,
  initialSender,
}: {
  items: SmsMessage[];
  loading?: boolean;
  mobile?: string;
  footer?: React.ReactNode;
  initialSender?: string | null;
}) {
  const threads = useMemo(() => groupThreads(items), [items]);
  const [open, setOpen] = useState<string | null>(initialSender ?? null);
  const [now, setNow] = useState<string>("");
  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: false }));
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, []);
  const thread = threads.find((t) => t.sender === open) ?? null;

  return (
    <div className="mx-auto w-full max-w-[340px]" data-testid="demo-phone">
      <div className="relative rounded-[2.8rem] bg-gradient-to-b from-[#1f2b29] to-[#0b1211] p-2.5 shadow-[0_40px_80px_-30px_rgb(0_0_0/0.6)] ring-1 ring-white/10">
        <div className="relative flex h-[600px] flex-col overflow-hidden rounded-[2.25rem] bg-white text-[#0d1f1b] dark:bg-[#0f1716] dark:text-[#e6f0ed]">
          <div className="flex items-center justify-between px-6 pb-1 pt-3 text-[11px] font-semibold">
            <span aria-hidden>{now}</span>
            <span aria-hidden className="absolute left-1/2 top-2 h-6 w-24 -translate-x-1/2 rounded-full bg-black" />
            <span className="flex items-center gap-1" aria-hidden>
              <Signal className="h-3 w-3" /> <Wifi className="h-3 w-3" /> <span className="ml-0.5 inline-block h-2.5 w-5 rounded-sm border border-current p-px"><span className="block h-full w-3/4 rounded-[1px] bg-current" /></span>
            </span>
          </div>
          <div className="relative flex-1 overflow-hidden">
            <AnimatePresence mode="wait" initial={false}>
              {thread ? (
                <ThreadView key={thread.sender} thread={thread} onBack={() => setOpen(null)} />
              ) : (
                <motion.div key="list" initial={{ x: -30, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -30, opacity: 0 }} transition={{ duration: 0.2 }} className="flex h-full flex-col">
                  <div className="px-4 pb-2 pt-1">
                    <h2 className="text-2xl font-extrabold tracking-tight">Messages</h2>
                    {mobile && <p className="text-[11px] opacity-60">Demo SIM · +91 {mobile}</p>}
                  </div>
                  <ul className="flex-1 divide-y divide-black/5 overflow-y-auto dark:divide-white/10" aria-label="SMS conversations">
                    {loading &&
                      Array.from({ length: 4 }).map((_, i) => (
                        <li key={i} className="flex items-center gap-3 px-4 py-3">
                          <span className="shimmer h-10 w-10 rounded-full" />
                          <span className="flex-1 space-y-1.5"><span className="shimmer block h-3 w-1/3 rounded" /><span className="shimmer block h-3 w-4/5 rounded" /></span>
                        </li>
                      ))}
                    {!loading && threads.length === 0 && (
                      <li className="px-6 py-16 text-center text-sm opacity-60">No messages yet. OTPs and bank alerts will land here.</li>
                    )}
                    {threads.map((t) => (
                      <li key={t.sender}>
                        <button type="button" onClick={() => setOpen(t.sender)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-black/[0.03] dark:hover:bg-white/5" data-testid="sms-thread" aria-label={`${t.sender}, ${t.messages.length} message${t.messages.length === 1 ? "" : "s"}`}>
                          <SenderBadge sender={t.sender} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline justify-between gap-2">
                              <span className="truncate text-sm font-bold">{t.sender}</span>
                              <span className="shrink-0 text-[10px] opacity-60">{clock(t.last.created_at)}</span>
                            </span>
                            <span className="block truncate text-[11px] font-medium opacity-60">{t.name}</span>
                            <span className="line-clamp-2 text-xs opacity-80">{t.last.body}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <div className={cn("px-4 pb-2 pt-1 text-center text-[10px] opacity-60", !footer && "pb-3")}>{footer ?? "Simulated SMS · demo phone"}</div>
          <div aria-hidden className="mx-auto mb-2 h-1 w-28 rounded-full bg-current opacity-30" />
        </div>
      </div>
    </div>
  );
}
