"use client";

import { Building2, Check, Landmark, Undo2, X, Zap } from "lucide-react";
import { animate, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** Animates a number from 0 to `value` (instant when reduced motion is on). */
export function CountUp({ value, format, duration = 0.9, className }: { value: number; format: (n: number) => string; duration?: number; className?: string }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  useEffect(() => {
    if (reduce) {
      setShown(value);
      return;
    }
    const controls = animate(0, value, { duration, ease: [0.16, 1, 0.3, 1], onUpdate: (v) => setShown(Math.round(v)) });
    return () => controls.stop();
  }, [value, duration, reduce]);
  return (
    <span className={cn("tabular-nums", className)}>
      <span aria-hidden>{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}

const CONFETTI_COLORS = ["#f2a71b", "#10b981", "#0b6e62", "#f472b6", "#60a5fa", "#fde047"];

/** Deterministic confetti burst radiating from the centre. */
export function Confetti({ count = 26 }: { count?: number }) {
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center" data-testid="confetti">
      {Array.from({ length: count }).map((_, i) => {
        const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.2;
        const dist = 90 + (i % 5) * 22;
        const x = Math.cos(angle) * dist;
        const y = Math.sin(angle) * dist - 20;
        const size = 6 + (i % 3) * 2;
        return (
          <motion.span
            key={i}
            className="absolute rounded-[2px]"
            style={{ width: size, height: size * (i % 2 ? 1 : 0.5), background: CONFETTI_COLORS[i % CONFETTI_COLORS.length] }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 0.4, rotate: 0 }}
            animate={{ x, y: [0, y, y + 60], opacity: [0, 1, 0], scale: 1, rotate: (i % 2 ? 1 : -1) * 260 }}
            transition={{ duration: 1.5, delay: 0.25 + (i % 6) * 0.025, ease: "easeOut" }}
          />
        );
      })}
    </div>
  );
}

type Outcome = "success" | "failure" | "reversed";

/**
 * The big status mark on a result screen: a drawn checkmark with ripple rings and confetti,
 * a shaking red cross, or an amber "returned" arrow.
 */
export function OutcomeMark({ outcome, size = 96, celebrate = true }: { outcome: Outcome; size?: number; celebrate?: boolean }) {
  const reduce = useReducedMotion();
  const color = outcome === "success" ? "var(--success)" : outcome === "failure" ? "var(--destructive)" : "var(--warning)";
  return (
    <div className="relative flex items-center justify-center" style={{ width: size * 2, height: size * 1.6 }} data-testid={`outcome-${outcome}`}>
      {outcome === "success" && celebrate && <Confetti />}
      {outcome === "success" && !reduce &&
        [0, 1].map((i) => (
          <motion.span
            key={i}
            aria-hidden
            className="absolute rounded-full border-2"
            style={{ width: size, height: size, borderColor: color }}
            initial={{ scale: 0.8, opacity: 0.6 }}
            animate={{ scale: 1.9, opacity: 0 }}
            transition={{ duration: 1.2, delay: 0.35 + i * 0.35, ease: "easeOut" }}
          />
        ))}
      <motion.div
        aria-hidden
        className="relative flex items-center justify-center rounded-full"
        style={{ width: size, height: size, background: `color-mix(in oklab, ${color} 16%, transparent)` }}
        initial={{ scale: 0.4, opacity: 0 }}
        animate={outcome === "failure" ? { scale: 1, opacity: 1, x: [0, -10, 10, -8, 8, -4, 0] } : { scale: 1, opacity: 1 }}
        transition={outcome === "failure" ? { scale: { type: "spring", stiffness: 260, damping: 16 }, x: { delay: 0.45, duration: 0.5 } } : { type: "spring", stiffness: 260, damping: 16 }}
      >
        <span className="absolute inset-2 rounded-full" style={{ background: color, opacity: 0.95 }} />
        <svg viewBox="0 0 52 52" className="relative" style={{ width: size * 0.55, height: size * 0.55 }}>
          {outcome === "success" && (
            <motion.path d="M14 27 l8 8 l17-18" fill="none" stroke="#fff" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round"
              initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.45, delay: 0.25, ease: "easeOut" }} />
          )}
          {outcome === "failure" && (
            <>
              <motion.path d="M17 17 L35 35" fill="none" stroke="#fff" strokeWidth={5} strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.25, delay: 0.2 }} />
              <motion.path d="M35 17 L17 35" fill="none" stroke="#fff" strokeWidth={5} strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.25, delay: 0.4 }} />
            </>
          )}
          {outcome === "reversed" && (
            <motion.path d="M36 32 a11 11 0 1 1 -3 -14 M34 12 v7 h-7" fill="none" stroke="#fff" strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round"
              initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.6, delay: 0.25 }} />
          )}
        </svg>
      </motion.div>
    </div>
  );
}

export interface FlowStage {
  key: string;
  label: string;
  sub?: string;
}

export const DEFAULT_STAGES: FlowStage[] = [
  { key: "payer", label: "Your bank" },
  { key: "switch", label: "PayNova switch" },
  { key: "payee", label: "Payee bank" },
];

/**
 * Money moving through the network: payer bank -> switch -> payee bank. `reached` is how many hops
 * have completed (0..3). `state` colours the run; "reversed" sends the coin back to the payer.
 */
export function MoneyFlow({
  stages = DEFAULT_STAGES,
  reached,
  state = "running",
  label,
}: {
  stages?: FlowStage[];
  reached: number;
  state?: "running" | "success" | "failure" | "reversed";
  label?: string;
}) {
  const reduce = useReducedMotion();
  const icons = [Building2, Zap, Landmark];
  const track = Math.min(reached, stages.length - 1) / (stages.length - 1);
  const tone = state === "failure" ? "var(--destructive)" : state === "reversed" ? "var(--warning)" : "var(--primary)";
  const coinAt = state === "reversed" ? 0 : track;
  return (
    <div className="w-full" role="progressbar" aria-label={label ?? "Payment progress"} aria-valuemin={0} aria-valuemax={stages.length} aria-valuenow={Math.min(reached, stages.length)} data-testid="money-flow" data-state={state}>
      <div className="relative mx-6 mt-2 h-14">
        <div className="absolute left-0 right-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-muted" />
        <motion.div
          className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full"
          style={{ background: `linear-gradient(90deg, ${tone}, color-mix(in oklab, ${tone}, white 25%))` }}
          initial={false}
          animate={{ width: `${track * 100}%` }}
          transition={{ duration: reduce ? 0 : 0.45, ease: "easeInOut" }}
        />
        {state === "running" && !reduce && (
          <motion.div
            aria-hidden
            className="absolute top-1/2 h-1.5 w-16 -translate-y-1/2 rounded-full"
            style={{ background: `linear-gradient(90deg, transparent, color-mix(in oklab, ${tone} 60%, white), transparent)` }}
            animate={{ left: ["0%", "85%"] }}
            transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
          />
        )}
        {stages.map((s, i) => {
          const Icon = icons[i % icons.length]!;
          const done = i < reached || (i === stages.length - 1 && reached >= stages.length);
          const failedHere = (state === "failure" || state === "reversed") && i === Math.min(reached, stages.length - 1) && i > 0;
          return (
            <div key={s.key} className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${(i / (stages.length - 1)) * 100}%` }}>
              <motion.span
                className={cn(
                  "flex h-12 w-12 items-center justify-center rounded-2xl border-2 bg-card shadow-md transition-colors",
                  failedHere ? "border-destructive text-destructive" : done || i <= reached ? "border-primary text-primary" : "border-border text-muted-foreground",
                )}
                animate={i === reached && state === "running" && !reduce ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                transition={{ duration: 0.9, repeat: i === reached && state === "running" ? Infinity : 0 }}
              >
                {failedHere ? <X className="h-5 w-5" aria-hidden /> : done ? <Check className="h-5 w-5" aria-hidden /> : <Icon className="h-5 w-5" aria-hidden />}
              </motion.span>
            </div>
          );
        })}
        <motion.span
          aria-hidden
          className="absolute top-0 z-10 flex h-6 w-6 -translate-x-1/2 -translate-y-1/3 items-center justify-center rounded-full text-[10px] font-black text-[#3a2400] shadow-lg"
          style={{ background: "radial-gradient(circle at 35% 30%, #ffe3a3, #f2a71b 60%, #c97f05)" }}
          initial={false}
          animate={{ left: `${coinAt * 100}%`, y: reduce ? 0 : [0, -6, 0] }}
          transition={{ left: { duration: reduce ? 0 : 0.5, ease: "easeInOut" }, y: { duration: 0.6, repeat: state === "running" ? Infinity : 0 } }}
        >
          ₹
        </motion.span>
      </div>
      <ol className="mt-3 grid text-center text-xs" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
        {stages.map((s, i) => (
          <li key={s.key} className={cn("px-1", i <= reached ? "font-semibold text-foreground" : "text-muted-foreground")}>
            {s.label}
            {s.sub && <span className="block truncate text-[10px] font-normal text-muted-foreground">{s.sub}</span>}
          </li>
        ))}
      </ol>
      {state === "reversed" && (
        <p className="mt-2 flex items-center justify-center gap-1 text-xs font-medium text-warning">
          <Undo2 className="h-3.5 w-3.5" aria-hidden /> Money returned to your bank
        </p>
      )}
    </div>
  );
}

/** How far a transaction got through the network, from its status timeline. */
export function hopsFromEvents(status: string, events?: { status: string }[]): number {
  const seen = new Set([...(events ?? []).map((e) => e.status), status]);
  if (seen.has("SUCCESS") || seen.has("CREDITED")) return 3;
  if (seen.has("REVERSED") || seen.has("DEBITED")) return 2;
  return seen.has("INITIATED") ? 1 : 0;
}

/** Advances 0 -> target one hop at a time so the coin visibly travels. */
export function useStagedHops(target: number, stepMs = 420): number {
  const reduce = useReducedMotion();
  const [hops, setHops] = useState(reduce ? target : 0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (reduce) {
      setHops(target);
      return;
    }
    const tick = () => {
      setHops((h) => {
        if (h >= target) return h;
        timer.current = setTimeout(tick, stepMs);
        return h + 1;
      });
    };
    timer.current = setTimeout(tick, stepMs / 2);
    return () => clearTimeout(timer.current);
  }, [target, stepMs, reduce]);
  return hops;
}
