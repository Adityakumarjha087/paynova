"use client";

import { Check, Copy, Inbox, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { request } from "@/lib/api";

export const merchantApi = <T,>(path: string, init?: RequestInit) => request<T>("psp", `/api/merchant${path}`, init);

export function epochToDate(sec: number | null | undefined): string {
  if (!sec) return "—";
  return new Date(sec * 1000).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard unavailable */
        }
      }}
    >
      {done ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {done ? "Copied" : "Copy"}
    </Button>
  );
}

export function Table({ head, children, empty }: { head: string[]; children: React.ReactNode; empty?: boolean }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-[var(--shadow-soft)] dark:border-border dark:shadow-none">
      <div className="max-h-[70vh] overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-muted/90 text-left text-[11px] uppercase tracking-wider text-muted-foreground backdrop-blur">
            <tr>
              {head.map((h, i) => (
                <th key={`${h}-${i}`} scope="col" className="whitespace-nowrap px-4 py-2.5 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70 [&>tr]:transition-colors [&>tr:hover]:bg-muted/50 [&_td]:px-4 [&_td]:py-3">{children}</tbody>
        </table>
      </div>
      {empty && (
        <div className="flex flex-col items-center gap-2 p-10 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Inbox className="h-6 w-6" aria-hidden />
          </span>
          <p className="text-sm text-muted-foreground">Nothing here yet.</p>
        </div>
      )}
    </div>
  );
}

export function SecretOnce({ title, rows, onClose }: { title: string; rows: { label: string; value: string }[]; onClose: () => void }) {
  return (
    <div role="alert" className="rounded-2xl border border-warning/40 bg-gradient-to-br from-warning/15 to-warning/5 p-4">
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-warning/20 text-warning">
          <ShieldAlert className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold">{title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Copy it now — the secret is shown only once.</p>
        </div>
      </div>
      <div className="mt-3 space-y-2">
        {rows.map((r) => (
          <div key={r.label} className="flex flex-wrap items-center gap-2">
            <span className="w-24 text-xs font-medium text-muted-foreground">{r.label}</span>
            <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-card px-2.5 py-1.5 font-mono text-xs" data-testid={`secret-${r.label.toLowerCase().replace(/\s/g, "-")}`}>
              {r.value}
            </code>
            <CopyButton value={r.value} label={`Copy ${r.label}`} />
          </div>
        ))}
      </div>
      <Button variant="ghost" size="sm" className="mt-2" onClick={onClose}>
        Done
      </Button>
    </div>
  );
}
