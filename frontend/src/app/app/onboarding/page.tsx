"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError, patch, psp } from "@/lib/api";
import { useMe } from "@/lib/psp-hooks";

export default function Onboarding() {
  const router = useRouter();
  const qc = useQueryClient();
  const me = useMe();
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [avail, setAvail] = useState<{ available: boolean; reason: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saved = useRef(false);

  useEffect(() => {
    if (me.data?.onboarded && !saved.current) router.replace("/app");
  }, [me.data, router]);

  useEffect(() => {
    if (handle.length < 3) return setAvail(null);
    const t = setTimeout(async () => {
      try {
        setAvail(await psp(`/vpas/available?handle=${encodeURIComponent(handle)}`));
      } catch {
        setAvail(null);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [handle]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await psp("/me", patch({ full_name: name.trim(), handle: handle || null }));
      saved.current = true;
      await qc.invalidateQueries({ queryKey: ["me"] });
      router.replace("/app/link");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save profile");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5 pt-4">
      <div>
        <h1 className="text-2xl font-bold">Set up your profile</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Your UPI ID <span className="font-mono">{me.data?.mobile}@paynova</span> is ready. Pick a custom one too.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="full-name">Full name</Label>
        <Input id="full-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required minLength={2} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="handle">Custom UPI ID</Label>
        <div className="flex items-center gap-2">
          <Input id="handle" value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9.\-_]/g, ""))} placeholder="yourname" aria-describedby="handle-status" />
          <span className="text-sm text-muted-foreground">@paynova</span>
        </div>
        <p id="handle-status" className="flex items-center gap-1 text-xs" aria-live="polite">
          {avail?.available && (<><Check className="h-3.5 w-3.5 text-success" /> <span className="text-success">Available</span></>)}
          {avail && !avail.available && (<><X className="h-3.5 w-3.5 text-destructive" /> <span className="text-destructive">{avail.reason}</span></>)}
        </p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy || name.trim().length < 2 || (handle.length > 0 && !avail?.available)}>
        {busy ? "Saving…" : "Continue"}
      </Button>
    </form>
  );
}
