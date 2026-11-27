"use client";

import { Check, Copy } from "lucide-react";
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
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
      {empty && <p className="p-6 text-center text-sm text-muted-foreground">Nothing here yet.</p>}
    </div>
  );
}

export function SecretOnce({ title, rows, onClose }: { title: string; rows: { label: string; value: string }[]; onClose: () => void }) {
  return (
    <div role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-4">
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-xs text-muted-foreground">Copy it now — the secret is shown only once.</p>
      <div className="mt-3 space-y-2">
        {rows.map((r) => (
          <div key={r.label} className="flex flex-wrap items-center gap-2">
            <span className="w-24 text-xs text-muted-foreground">{r.label}</span>
            <code className="flex-1 break-all rounded bg-card px-2 py-1 text-xs" data-testid={`secret-${r.label.toLowerCase().replace(/\s/g, "-")}`}>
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
