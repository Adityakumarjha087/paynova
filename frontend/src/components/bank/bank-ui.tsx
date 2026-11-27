"use client";

import { Badge } from "@/components/ui/feedback";
import { ApiError } from "@/lib/api";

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
