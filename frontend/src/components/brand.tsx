import { cn } from "@/lib/utils";

/** PayNova mark: an original four-point "nova" spark inside a rounded tile. */
export function Logo({ className, withText = true }: { className?: string; withText?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <svg viewBox="0 0 32 32" className="h-8 w-8 drop-shadow-sm" aria-hidden>
        <defs>
          <linearGradient id="pn-tile" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#0a5f55" />
            <stop offset="1" stopColor="#14a37f" />
          </linearGradient>
          <linearGradient id="pn-spark" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffd27a" />
            <stop offset="1" stopColor="#f2a71b" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="9" fill="url(#pn-tile)" />
        <path d="M16 5c.9 5.6 3.4 8.1 9 9-5.6.9-8.1 3.4-9 9-.9-5.6-3.4-8.1-9-9 5.6-.9 8.1-3.4 9-9Z" fill="url(#pn-spark)" />
        <circle cx="16" cy="14" r="2.2" fill="#fff" />
      </svg>
      {withText && (
        <span>
          Pay<span className="text-gradient">Nova</span>
        </span>
      )}
    </span>
  );
}

export function DemoBanner({ className }: { className?: string }) {
  return (
    <div
      role="note"
      className={cn(
        "no-print w-full bg-gradient-to-r from-accent via-[color-mix(in_oklab,var(--accent),var(--brand-2)_12%)] to-accent px-3 py-1 text-center text-[11px] font-semibold tracking-wide text-accent-foreground",
        className,
      )}
    >
      Demo — simulated money only. No real banks, accounts or payments are involved.
    </div>
  );
}

export function BankMark({ theme, name, className }: { theme: string; name: string; className?: string }) {
  const shapes: Record<string, React.ReactNode> = {
    aurora: <path d="M4 22c4-10 8-14 12-14s8 4 12 14" stroke="var(--brand-2)" strokeWidth="3" fill="none" strokeLinecap="round" />,
    meridian: <path d="M16 5v22M5 16h22" stroke="var(--brand-2)" strokeWidth="3" strokeLinecap="round" />,
    kaveri: <path d="M5 12c4 0 4 4 8 4s4-4 8-4 4 4 6 4M5 20c4 0 4 4 8 4s4-4 8-4 4 4 6 4" stroke="var(--brand-2)" strokeWidth="2.5" fill="none" strokeLinecap="round" />,
  };
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold", className)}>
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden>
        <rect width="32" height="32" rx="8" fill="var(--brand)" />
        {shapes[theme] ?? null}
      </svg>
      <span>{name}</span>
    </span>
  );
}
