"use client";

import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BackHeader } from "@/components/app/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { post, psp } from "@/lib/api";
import { rupees } from "@/lib/format";

interface Answer { answer: string; facts: { by_category: { category: string; total_paise: number }[]; period: string } }
const SUGGESTIONS = ["How much did I spend on food last month?", "What did I spend on travel in the last 30 days?", "How much did I receive this month?", "Where did my money go this year?"];

export default function Insights() {
  const [q, setQ] = useState("");
  const ask = useMutation({ mutationFn: (question: string) => psp<Answer>("/insights", post({ question })) });
  const data = ask.data?.facts.by_category.map((c) => ({ name: c.category, value: c.total_paise / 100 })) ?? [];
  return (
    <div className="space-y-4">
      <BackHeader title="Spend insights" />
      <p className="text-sm text-muted-foreground">Ask in plain language. Answers use only your own transactions.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 3) ask.mutate(q); }} className="space-y-2">
        <Label htmlFor="insight-q" className="sr-only">Question</Label>
        <div className="flex gap-2"><Input id="insight-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="How much did I spend on food last month?" /><Button type="submit" disabled={ask.isPending}>Ask</Button></div>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => { setQ(s); ask.mutate(s); }} className="rounded-full bg-muted px-3 py-1 text-xs hover:bg-border">{s}</button>)}
      </div>
      {ask.data && (
        <Card className="space-y-4 p-4">
          <p className="flex gap-2 text-sm" aria-live="polite"><Sparkles className="h-4 w-4 shrink-0 text-brand-2" /> {ask.data.answer}</p>
          {data.length > 0 && (
            <div className="h-56" aria-label={`Spending by category, ${ask.data.facts.period}`} role="img">
              <ResponsiveContainer>
                <BarChart data={data} layout="vertical" margin={{ left: 10, right: 10 }}>
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="name" width={90} tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(v) => rupees(Number(v) * 100)} cursor={{ fill: "var(--muted)" }} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8 }} />
                  <Bar dataKey="value" fill="var(--series-1)" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
