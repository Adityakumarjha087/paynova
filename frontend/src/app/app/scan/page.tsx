"use client";

import jsQR from "jsqr";
import { Camera, ImageUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BackHeader } from "@/components/app/app-shell";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { parseIntent } from "@/lib/upi";

export default function Scan() {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const stream = useRef<MediaStream | null>(null);

  const go = (text: string) => {
    const intent = parseIntent(text);
    if (!intent) return setError("That QR code is not a UPI payment code");
    const q = new URLSearchParams({ pa: intent.pa });
    if (intent.am) q.set("am", intent.am);
    if (intent.tn) q.set("tn", intent.tn);
    if (intent.tr) q.set("tr", intent.tr);
    stop();
    router.push(`/app/pay?${q.toString()}`);
  };

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setActive(false);
  };

  useEffect(() => stop, []);

  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const tick = () => {
      const v = video.current;
      const c = canvas.current;
      if (v && c && v.readyState === v.HAVE_ENOUGH_DATA) {
        c.width = v.videoWidth;
        c.height = v.videoHeight;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const code = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
          if (code?.data) return go(code.data);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const start = async () => {
    setError(null);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (video.current) {
        video.current.srcObject = stream.current;
        await video.current.play();
      }
      setActive(true);
    } catch {
      setError("Camera not available. Upload a QR image or paste the UPI link instead.");
    }
  };

  const upload = async (file: File) => {
    setError(null);
    const bitmap = await createImageBitmap(file);
    const c = document.createElement("canvas");
    c.width = bitmap.width;
    c.height = bitmap.height;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(bitmap, 0, 0);
    const code = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    if (code?.data) go(code.data);
    else setError("No QR code found in that image");
  };

  return (
    <div className="space-y-4">
      <BackHeader title="Scan & pay" />
      <div className="relative aspect-square overflow-hidden rounded-2xl bg-black">
        <video ref={video} className="h-full w-full object-cover" playsInline muted aria-label="Camera preview" />
        {!active && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white">
            <Camera className="h-10 w-10 opacity-80" aria-hidden />
            <Button onClick={start}>Start camera</Button>
          </div>
        )}
        {active && <div className="pointer-events-none absolute inset-10 rounded-2xl border-4 border-brand-2/80" aria-hidden />}
      </div>
      <canvas ref={canvas} className="hidden" />
      <div className="flex gap-2">
        <label className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border border-border bg-card py-2 text-sm font-medium hover:bg-muted">
          <ImageUp className="h-4 w-4" /> Upload QR image
          <input type="file" accept="image/*" className="sr-only" aria-label="Upload QR image" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </label>
        {active && <Button variant="outline" onClick={stop}>Stop</Button>}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); go(manual); }} className="space-y-1.5">
        <Label htmlFor="manual-intent">Or paste a UPI link / UPI ID</Label>
        <div className="flex gap-2">
          <Input id="manual-intent" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="upi://pay?pa=…" />
          <Button type="submit" variant="outline">Go</Button>
        </div>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
