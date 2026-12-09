import * as React from "react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "card-3d rounded-2xl border border-border/70 bg-card shadow-[var(--shadow-soft)] dark:border-border dark:shadow-none",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 p-5 pb-3", className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("text-base font-semibold tracking-tight", className)} {...props} />;
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-muted-foreground", className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5 pt-0", className)} {...props} />;
}

/** Elevated stat tile used by the consoles. */
export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = "brand",
  className,
  ...props
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: "brand" | "amber" | "violet" | "rose" | "emerald" | "sky";
} & Omit<React.HTMLAttributes<HTMLDivElement>, "title">) {
  const tones = {
    brand: "from-primary/15 to-primary/5 text-primary",
    amber: "from-amber-400/25 to-amber-400/5 text-amber-700 dark:text-amber-300",
    violet: "from-violet-500/20 to-violet-500/5 text-violet-700 dark:text-violet-300",
    rose: "from-rose-500/20 to-rose-500/5 text-rose-700 dark:text-rose-300",
    emerald: "from-emerald-500/20 to-emerald-500/5 text-emerald-700 dark:text-emerald-300",
    sky: "from-sky-500/20 to-sky-500/5 text-sky-700 dark:text-sky-300",
  };
  return (
    <Card className={cn("relative overflow-hidden p-4", className)} {...props}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
          <p className="mt-1.5 whitespace-nowrap text-xl font-bold tracking-tight tabular-nums 2xl:text-2xl">{value}</p>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {icon && (
          <span aria-hidden className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br", tones[tone])}>
            {icon}
          </span>
        )}
      </div>
    </Card>
  );
}
