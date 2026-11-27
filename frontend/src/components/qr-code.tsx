"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function QrCode({ value, size = 220, label }: { value: string; size?: number; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: "M" })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [value, size]);
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} width={size} height={size} alt={label} className="rounded-lg bg-white p-2" data-testid="qr-image" />
  ) : (
    <div style={{ width: size, height: size }} className="animate-pulse rounded-lg bg-muted" aria-label={label} />
  );
}

export async function qrDataUrl(value: string): Promise<string> {
  return QRCode.toDataURL(value, { margin: 2, width: 640 });
}
