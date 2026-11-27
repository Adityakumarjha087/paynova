import type { GatewayOrder, GatewayPayment } from "@/lib/types";

export interface CheckoutView {
  order: GatewayOrder;
  merchant: { name: string | null; vpa: string; category: string | null };
  upi_intent: string;
  payments: GatewayPayment[];
  test_values: { upi: string[]; cards: Record<string, string>; otp: string | null };
}

export const SANDBOX_UPI = ["success@paynova", "failure@paynova", "timeout@paynova"];
export const TEST_CARDS: { number: string; outcome: string }[] = [
  { number: "4111 1111 1111 1111", outcome: "Success (OTP step)" },
  { number: "4000 0000 0000 0002", outcome: "Declined" },
  { number: "4000 0000 0000 0119", outcome: "Timeout" },
];

export const PENDING_STATES = new Set(["pending", "requires_otp", "requires_bank_auth", "created"]);
export const CAPTURED_STATES = new Set(["captured", "refunded", "partially_refunded"]);

/** Only same-origin relative paths are accepted as callbacks (no open redirects). */
export function safeCallback(callback: string | null | undefined): string | null {
  if (!callback) return null;
  if (!callback.startsWith("/") || callback.startsWith("//") || callback.startsWith("/\\")) return null;
  return callback;
}

/** Where to send the payer after a captured payment, or null to stay on the success screen. */
export function successRedirect(
  order: Pick<GatewayOrder, "id" | "purpose">,
  payment: Pick<GatewayPayment, "id" | "signature">,
  callback: string | null | undefined,
): string | null {
  const params = new URLSearchParams({ order_id: order.id, payment_id: payment.id, signature: payment.signature ?? "" });
  const target = safeCallback(callback) ?? (order.purpose === "topup" ? "/app/wallet" : null);
  if (!target) return null;
  return `${target}${target.includes("?") ? "&" : "?"}${params.toString()}`;
}

export function formatCardNumber(raw: string): string {
  return raw
    .replace(/\D/g, "")
    .slice(0, 19)
    .replace(/(\d{4})(?=\d)/g, "$1 ");
}

export function formatExpiry(raw: string): string {
  const d = raw.replace(/\D/g, "").slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
}
