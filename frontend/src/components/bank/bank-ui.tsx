"use client";

import { Badge } from "@/components/ui/feedback";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

export function errorMessage(err: unknown, fallback = "Something went wrong"): string {
  if (err instanceof ApiError) return err.code.length <= 3 ? `${err.code}: ${err.message}` : err.message;
  return fallback;
}

export function AccountStatus({ status, upi }: { status: string; upi?: boolean }) {
  return (
    <span className="inline-flex gap-1">
      <Badge tone={status === "active" ? "success" : "danger"}>{status}</Badge>
      {upi === false && <Badge tone="warning">UPI off</Badge>}
    </span>
  );
}

export async function downloadBlob(res: Response, filename: string): Promise<void> {
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Per-bank personality for the fictional institutions (copy + motif), on top of the colour tokens. */
export const BANK_FLAVOR: Record<string, { motto: string; promise: string }> = {
  aurora: { motto: "Bright, simple, always on", promise: "Instant IMPS, card controls and UPI management in one calm place." },
  meridian: { motto: "Steady since day one", promise: "Considered banking for people who like their numbers precise." },
  kaveri: { motto: "Money that flows with you", promise: "Everyday banking rooted in trust, from savings to transfers." },
};

export function flavorFor(theme: string | undefined) {
  return BANK_FLAVOR[theme ?? ""] ?? { motto: "Simulated net-banking", promise: "A fictional bank inside the PayNova sandbox." };
}

/** Original emblem for each fictional bank: an arc (Aurora), a compass cross (Meridian), river waves (Kaveri). */
export function BankEmblem({ theme, className, onDark = false }: { theme: string; className?: string; onDark?: boolean }) {
  const stroke = onDark ? "#fff" : "var(--brand-2)";
  const shapes: Record<string, React.ReactNode> = {
    aurora: (
      <>
        <path d="M6 23c3.5-9 6.5-13 10-13s6.5 4 10 13" stroke={stroke} strokeWidth="3" fill="none" strokeLinecap="round" />
        <circle cx="16" cy="7" r="2" fill={stroke} />
      </>
    ),
    meridian: (
      <>
        <circle cx="16" cy="16" r="9" stroke={stroke} strokeWidth="1.6" fill="none" opacity="0.7" />
        <path d="M16 4.5 18.2 16 16 27.5 13.8 16Z" fill={stroke} />
        <path d="M4.5 16 16 14.2 27.5 16 16 17.8Z" fill={stroke} opacity="0.75" />
      </>
    ),
    kaveri: (
      <path
        d="M5 12c4 0 4 4 8 4s4-4 8-4 4 4 6 4M5 20c4 0 4 4 8 4s4-4 8-4 4 4 6 4"
        stroke={stroke}
        strokeWidth="2.6"
        fill="none"
        strokeLinecap="round"
      />
    ),
  };
  return (
    <svg viewBox="0 0 32 32" className={cn("h-9 w-9 shrink-0", className)} aria-hidden>
      <defs>
        <linearGradient id={`emb-${theme}-${onDark ? "d" : "l"}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--hero-from)" />
          <stop offset="1" stopColor="var(--hero-to)" />
        </linearGradient>
      </defs>
      <rect
        width="32"
        height="32"
        rx="9"
        fill={onDark ? "rgb(255 255 255 / 0.14)" : `url(#emb-${theme}-l)`}
        stroke={onDark ? "rgb(255 255 255 / 0.35)" : "none"}
      />
      {shapes[theme] ?? null}
    </svg>
  );
}

/** Large decorative motif drawn over hero panels (purely visual). */
export function BankMotif({ theme, className }: { theme: string; className?: string }) {
  const common = "pointer-events-none absolute select-none text-white";
  if (theme === "meridian") {
    return (
      <svg aria-hidden viewBox="0 0 200 200" className={cn(common, "opacity-[0.12]", className)}>
        {[90, 70, 50, 30].map((r) => (
          <circle key={r} cx="100" cy="100" r={r} stroke="currentColor" strokeWidth="1" fill="none" />
        ))}
        <path d="M100 0v200M0 100h200" stroke="var(--brand-2)" strokeWidth="1.5" />
        <path d="M100 18 108 100 100 182 92 100Z" fill="currentColor" />
      </svg>
    );
  }
  if (theme === "kaveri") {
    return (
      <svg aria-hidden viewBox="0 0 200 200" className={cn(common, "opacity-[0.14]", className)}>
        {[40, 70, 100, 130, 160].map((y) => (
          <path key={y} d={`M0 ${y}c25 0 25 18 50 18s25-18 50-18 25 18 50 18 25-18 50-18`} stroke="currentColor" strokeWidth="2.5" fill="none" />
        ))}
      </svg>
    );
  }
  return (
    <svg aria-hidden viewBox="0 0 200 200" className={cn(common, "opacity-[0.14]", className)}>
      {[40, 65, 90, 115].map((r) => (
        <path key={r} d={`M${100 - r} 200A${r} ${r} 0 0 1 ${100 + r} 200`} stroke="currentColor" strokeWidth="2" fill="none" />
      ))}
    </svg>
  );
}

/** Page title block used across the net-banking screens. */
export function PageHeader({
  title,
  description,
  icon,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {icon && (
          <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/15 to-primary/5 text-primary ring-1 ring-primary/15">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
      </div>
      {actions}
    </div>
  );
}
