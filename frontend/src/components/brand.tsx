import { cn } from "@/lib/utils";

/** PayNova mark: an original four-point "nova" spark inside a rounded tile. */
export function Logo({ className, withText = true }: { className?: string; withText?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
        <rect width="32" height="32" rx="9" fill="var(--brand)" />
        <path d="M16 5c.9 5.6 3.4 8.1 9 9-5.6.9-8.1 3.4-9 9-.9-5.6-3.4-8.1-9-9 5.6-.9 8.1-3.4 9-9Z" fill="var(--brand-2)" />
        <circle cx="16" cy="14" r="2.2" fill="#fff" />
      </svg>
      {withText && (
        <span>
          Pay<span className="text-brand">Nova</span>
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
        "no-print w-full bg-accent px-3 py-1 text-center text-xs font-medium text-accent-foreground",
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
        <rect width="32" height="32" rx="6" fill="var(--brand)" />
        {shapes[theme] ?? null}
      </svg>
      <span>{name}</span>
    </span>
  );
}
