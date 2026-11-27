import { Badge } from "@/components/ui/feedback";

const tone: Record<string, "success" | "danger" | "warning" | "info" | "neutral"> = {
  SUCCESS: "success",
  captured: "success",
  paid: "success",
  APPROVED: "success",
  RESOLVED_REFUND: "success",
  delivered: "success",
  processed: "success",
  ACTIVE: "success",
  active: "success",
  FAILED: "danger",
  failed: "danger",
  DECLINED: "danger",
  REJECTED: "danger",
  frozen: "danger",
  REVERSED: "warning",
  EXPIRED: "neutral",
  refunded: "warning",
  partially_refunded: "warning",
  retrying: "warning",
  PAUSED: "warning",
  PENDING: "info",
  pending: "info",
  OPEN: "info",
  created: "neutral",
  attempted: "info",
  requires_otp: "info",
  requires_bank_auth: "info",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={tone[status] ?? "neutral"}>{status.replace(/_/g, " ").toLowerCase()}</Badge>;
}
