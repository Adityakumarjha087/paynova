"use client";

import { Delete, Lock } from "lucide-react";
import { motion, useAnimationControls } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface PinPadProps {
  title: string;
  subtitle?: string;
  lengths?: (4 | 6)[];
  busy?: boolean;
  error?: string | null;
  onSubmit: (pin: string) => void | Promise<void>;
  onCancel?: () => void;
}

/**
 * Accessible UPI PIN entry. Digits can be typed on the keyboard or tapped; the PIN only lives in
 * this component's state and is wiped as soon as it is submitted or the pad unmounts.
 */
export function PinPad({ title, subtitle, lengths = [4, 6], busy, error, onSubmit, onCancel }: PinPadProps) {
  const [pin, setPin] = useState("");
  const [length, setLength] = useState<4 | 6>(lengths[0] ?? 4);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus();
    return () => setPin("");
  }, []);

  const shake = useAnimationControls();
  useEffect(() => {
    if (error) {
      setPin("");
      void shake.start({ x: [0, -12, 12, -9, 9, -4, 0], transition: { duration: 0.45 } });
    }
  }, [error, shake]);

  const submit = useCallback(
    async (value: string) => {
      if (value.length !== length || busy) return;
      setPin("");
      await onSubmit(value);
    },
    [length, busy, onSubmit],
  );

  const press = (d: string) => {
    if (busy) return;
    setPin((p) => {
      const next = (p + d).slice(0, length);
      return next;
    });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (/^\d$/.test(e.key)) {
      e.preventDefault();
      press(e.key);
    } else if (e.key === "Backspace") {
      e.preventDefault();
      setPin((p) => p.slice(0, -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      void submit(pin);
    } else if (e.key === "Escape" && onCancel) {
      onCancel();
    }
  };

  return (
    <div
      ref={ref}
      tabIndex={0}
      onKeyDown={onKey}
      role="group"
      aria-label={`${title}. Type your ${length}-digit UPI PIN.`}
      className="flex flex-col items-center gap-5 rounded-3xl outline-none focus-visible:ring-2 focus-visible:ring-primary"
      data-testid="pin-pad"
    >
      <div className="text-center">
        <p className="flex items-center justify-center gap-2 font-bold">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/12 text-primary"><Lock className="h-3.5 w-3.5" aria-hidden /></span> {title}
        </p>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {lengths.length > 1 && (
        <div className="flex gap-1 rounded-full bg-muted p-1 text-xs" role="radiogroup" aria-label="PIN length">
          {lengths.map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={length === l}
              onClick={() => {
                setLength(l);
                setPin("");
              }}
              className={cn("rounded-full px-3 py-1 transition", length === l ? "bg-card font-semibold shadow-sm" : "text-muted-foreground")}
            >
              {l} digits
            </button>
          ))}
        </div>
      )}
      <motion.div animate={shake} className="flex gap-3.5" aria-live="polite" aria-label={`${pin.length} of ${length} digits entered`} data-testid="pin-dots" data-error={error ? "true" : undefined}>
        {Array.from({ length }).map((_, i) => {
          const filled = i < pin.length;
          return (
            <span key={i} className={cn("flex h-5 w-5 items-center justify-center rounded-full border-2 transition-colors", error && !pin.length ? "border-destructive" : "border-primary/60")}>
              <motion.span
                className="h-2.5 w-2.5 rounded-full bg-primary"
                initial={false}
                animate={{ scale: filled ? 1 : 0, opacity: filled ? 1 : 0 }}
                transition={{ type: "spring", stiffness: 600, damping: 22 }}
              />
            </span>
          );
        })}
      </motion.div>
      {error && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-1.5 text-center text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      <div className="grid grid-cols-3 gap-2.5">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <PadKey key={d} label={d} onClick={() => press(d)} disabled={busy} />
        ))}
        <button
          type="button"
          onClick={() => setPin((p) => p.slice(0, -1))}
          aria-label="Delete last digit"
          className="flex h-14 w-20 items-center justify-center rounded-2xl text-muted-foreground transition hover:bg-muted active:scale-95"
        >
          <Delete className="h-5 w-5" />
        </button>
        <PadKey label="0" onClick={() => press("0")} disabled={busy} />
        <button
          type="button"
          onClick={() => void submit(pin)}
          disabled={pin.length !== length || busy}
          aria-label="Submit PIN"
          className="flex h-14 w-20 items-center justify-center rounded-2xl bg-gradient-to-b from-[color-mix(in_oklab,var(--primary),white_12%)] to-primary text-sm font-bold text-primary-foreground shadow-[var(--shadow-glow)] transition active:scale-95 disabled:opacity-40 disabled:shadow-none"
        >
          {busy ? "…" : "OK"}
        </button>
      </div>
      {onCancel && (
        <button type="button" onClick={onCancel} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Cancel
        </button>
      )}
    </div>
  );
}

function PadKey({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={`Digit ${label}`}
      className="h-14 w-20 rounded-2xl border border-border/60 bg-card text-xl font-semibold shadow-sm transition hover:bg-muted active:scale-90 active:bg-primary/10 disabled:opacity-50"
    >
      {label}
    </button>
  );
}
