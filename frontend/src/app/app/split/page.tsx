"use client";

import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { BackHeader } from "@/components/app/app-shell";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError, post, psp } from "@/lib/api";
import { VPA_RE, rupees, toPaise } from "@/lib/format";

interface Contact { vpa: string; name: string }

export default function Split() {
  const router = useRouter();
  const contacts = useQuery({ queryKey: ["contacts"], queryFn: () => psp<Contact[]>("/contacts") });
  const [total, setTotal] = useState("");
  const [note, setNote] = useState("");
  const [people, setPeople] = useState<string[]>([]);
  const [entry, setEntry] = useState("");
  const [includeMe, setIncludeMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const paise = toPaise(total);
  const count = people.length + (includeMe ? 1 : 0);
  const share = paise && count ? Math.floor(paise / count) : 0;

  const add = (vpa: string) => {
    const v = vpa.trim().toLowerCase();
    if (!VPA_RE.test(v)) return setError("Enter a valid UPI ID");
    if (!people.includes(v)) setPeople([...people, v]);
    setEntry("");
    setError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paise || people.length === 0) return setError("Add an amount and at least one person");
    try {
      await psp("/split", post({ total: (paise / 100).toFixed(2), note: note || null, vpas: people, include_me: includeMe }));
      toast.success(`Requests sent to ${people.length} people`);
      router.push("/app/requests");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not split the bill");
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <BackHeader title="Split a bill" />
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5"><Label htmlFor="split-total">Total (₹)</Label><Input id="split-total" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value.replace(/[^\d.]/g, ""))} /></div>
        <div className="space-y-1.5"><Label htmlFor="split-note">For</Label><Input id="split-note" value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} placeholder="Dinner" /></div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="split-add">Add people</Label>
        <div className="flex gap-2">
          <Input id="split-add" value={entry} onChange={(e) => setEntry(e.target.value)} placeholder="friend@paynova" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(entry); } }} />
          <Button type="button" variant="outline" onClick={() => add(entry)}>Add</Button>
        </div>
        {!!contacts.data?.length && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {contacts.data.slice(0, 8).map((c) => (
              <button key={c.vpa} type="button" onClick={() => add(c.vpa)} className="rounded-full bg-muted px-2.5 py-1 text-xs hover:bg-border">+ {c.name}</button>
            ))}
          </div>
        )}
      </div>
      <ul className="space-y-1">
        {people.map((p) => (
          <li key={p} className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-sm">
            <span>{p}</span>
            <span className="flex items-center gap-2">{rupees(share)} <button type="button" aria-label={`Remove ${p}`} onClick={() => setPeople(people.filter((x) => x !== p))}><X className="h-4 w-4" /></button></span>
          </li>
        ))}
      </ul>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeMe} onChange={(e) => setIncludeMe(e.target.checked)} /> Include my share</label>
      {paise && count > 0 && <p className="text-sm text-muted-foreground">{count} people · {rupees(share)} each (rounding goes to the first person)</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full">Send split requests</Button>
    </form>
  );
}
