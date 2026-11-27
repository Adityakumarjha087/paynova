export interface UpiIntent {
  pa: string;
  pn: string;
  am?: string;
  tn?: string;
  tr?: string;
  cu: string;
}

/** Build a standard upi://pay deep link (same format the backend generates). */
export function buildIntent(i: { pa: string; pn: string; amountPaise?: number | null; note?: string; tr?: string }): string {
  const enc = (v: string) => encodeURIComponent(v).replace(/%40/g, "@");
  const parts = [`pa=${enc(i.pa)}`, `pn=${enc(i.pn)}`];
  if (i.amountPaise) parts.push(`am=${(i.amountPaise / 100).toFixed(2)}`);
  parts.push("cu=INR");
  if (i.note) parts.push(`tn=${enc(i.note)}`);
  if (i.tr) parts.push(`tr=${enc(i.tr)}`);
  return `upi://pay?${parts.join("&")}`;
}

export function parseIntent(raw: string): UpiIntent | null {
  const text = raw.trim();
  if (!text.toLowerCase().startsWith("upi://pay")) {
    // A bare UPI ID is accepted too.
    return /^[a-z0-9.\-_]+@[a-z0-9]+$/i.test(text) ? { pa: text.toLowerCase(), pn: "", cu: "INR" } : null;
  }
  const query = text.slice(text.indexOf("?") + 1);
  const params = new URLSearchParams(query);
  const pa = (params.get("pa") ?? "").toLowerCase();
  if (!pa.includes("@")) return null;
  const cu = params.get("cu") ?? "INR";
  if (cu !== "INR") return null;
  return {
    pa,
    pn: params.get("pn") ?? "",
    am: params.get("am") ?? undefined,
    tn: params.get("tn") ?? undefined,
    tr: params.get("tr") ?? undefined,
    cu,
  };
}
