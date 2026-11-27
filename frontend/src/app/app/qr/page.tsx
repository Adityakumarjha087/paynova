"use client";

import { Copy, Download, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BackHeader } from "@/components/app/app-shell";
import { QrCode, qrDataUrl } from "@/components/qr-code";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { rupees, toPaise } from "@/lib/format";
import { useMe } from "@/lib/psp-hooks";
import { buildIntent } from "@/lib/upi";

export default function MyQr() {
  const me = useMe();
  const [fixed, setFixed] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [mobile, setMobile] = useState(false);
  useEffect(() => setMobile(typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches), []);
  if (!me.data) return null;
  const vpa = me.data.vpas.find((v) => v.is_primary)?.handle ?? me.data.vpas[0]!.handle;
  const name = me.data.full_name ?? vpa;
  const paise = fixed ? toPaise(amount) : null;
  const intent = buildIntent({ pa: vpa, pn: name, amountPaise: paise, note: fixed ? note : undefined });

  const download = async () => {
    const a = document.createElement("a");
    a.href = await qrDataUrl(intent);
    a.download = `paynova-${vpa.split("@")[0]}${paise ? `-${paise / 100}` : ""}.png`;
    a.click();
  };

  return (
    <div className="space-y-4">
      <BackHeader title="My QR code" />
      <Card className="flex flex-col items-center gap-3 p-6">
        <QrCode value={intent} label={`UPI QR code for ${vpa}`} />
        <p className="font-semibold">{name}</p>
        <p className="font-mono text-sm text-muted-foreground">{vpa}</p>
        {paise && <p className="text-lg font-bold">{rupees(paise)}</p>}
        <p className="break-all rounded bg-muted px-2 py-1 text-center font-mono text-[11px] text-muted-foreground" data-testid="intent">{intent}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="outline" size="sm" onClick={() => { void navigator.clipboard.writeText(vpa); toast.success("UPI ID copied"); }}><Copy className="h-4 w-4" /> Copy UPI ID</Button>
          <Button variant="outline" size="sm" onClick={download}><Download className="h-4 w-4" /> Download</Button>
          {mobile && <a href={intent} className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-sm text-primary-foreground"><ExternalLink className="h-4 w-4" /> Open in UPI app</a>}
        </div>
      </Card>
      <Card className="space-y-3 p-4">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} /> Fixed amount (merchant / counter QR)
        </label>
        {fixed && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="qr-amount">Amount (₹)</Label><Input id="qr-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /></div>
            <div className="space-y-1.5"><Label htmlFor="qr-note">Note</Label><Input id="qr-note" maxLength={40} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">Standard <span className="font-mono">upi://pay</span> intent. Scan it with the PayNova scanner, or any app that understands the format.</p>
      </Card>
    </div>
  );
}
