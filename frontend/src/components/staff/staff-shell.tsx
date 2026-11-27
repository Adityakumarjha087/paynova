"use client";

import { useQuery } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { DemoBanner, Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { Input, Label } from "@/components/ui/input";
import { ApiError, logout, post, publicApi, staffApi } from "@/lib/api";
import { useSession, useSessions, type TokenPair } from "@/lib/session-store";
import { cn } from "@/lib/utils";
import type { StaffMe } from "./staff-types";

const StaffCtx = createContext<StaffMe | null>(null);

export function useStaff(): StaffMe {
  const s = useContext(StaffCtx);
  if (!s) throw new Error("useStaff outside StaffShell");
  return s;
}

export function StaffLogin({ title = "Staff console sign in" }: { title?: string }) {
  const setSession = useSessions((s) => s.setSession);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const t = await publicApi<TokenPair>("/api/staff/auth/login", post({ email: email.trim().toLowerCase(), password }));
      setSession("staff", t);
      setPassword("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign in failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="mx-auto mt-10 w-full max-w-md">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>For simulated bank staff and platform operators.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="staff-email">Email</Label>
            <Input id="staff-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="staff-password">Password</Label>
            <Input id="staff-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </Button>
          <p className="text-xs text-muted-foreground">
            Demo: staff.aurora@paynova.demo / Staff@1234 · ops@paynova.demo / Admin@1234
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

const STAFF_NAV = [
  ["/staff", "Customers"],
  ["/staff/new", "Open account"],
  ["/staff/transactions", "Transactions"],
  ["/staff/disputes", "Disputes"],
  ["/staff/audit", "Audit log"],
] as const;

export function StaffShell({ children, requireAdmin = false }: { children: React.ReactNode; requireAdmin?: boolean }) {
  const session = useSession("staff");
  const pathname = usePathname();
  const me = useQuery({
    queryKey: ["staff-me", session?.access_token.slice(-12)],
    queryFn: () => staffApi<StaffMe>("/api/staff/me"),
    enabled: !!session,
  });
  const header = (
    <>
      <DemoBanner />
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <Logo />
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium">
              {requireAdmin ? "Platform ops" : "Bank staff console"}
            </span>
            {me.data && (
              <span className="hidden text-sm text-muted-foreground sm:inline">
                {me.data.full_name} · {me.data.bank_name ?? "All banks"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            {session && (
              <Button variant="ghost" size="sm" onClick={() => void logout("staff")}>
                <LogOut className="h-4 w-4" /> Log out
              </Button>
            )}
          </div>
        </div>
        {session && me.data && (
          <nav aria-label="Console" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-2">
            {STAFF_NAV.map(([href, label]) => (
              <Link
                key={href}
                href={href}
                className={cn(
                  "whitespace-nowrap rounded-md px-3 py-1.5 text-sm",
                  (href === "/staff" ? pathname === href || pathname?.startsWith("/staff/customers") : pathname?.startsWith(href))
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                {label}
              </Link>
            ))}
            {me.data.role === "platform_admin" && (
              <Link
                href="/ops"
                className={cn(
                  "whitespace-nowrap rounded-md px-3 py-1.5 text-sm",
                  pathname?.startsWith("/ops") ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
                )}
              >
                Ops dashboard
              </Link>
            )}
          </nav>
        )}
      </header>
    </>
  );
  let body: React.ReactNode;
  if (!session) body = <StaffLogin title={requireAdmin ? "Platform ops sign in" : undefined} />;
  else if (me.isLoading) body = <div className="flex justify-center p-10"><Spinner /></div>;
  else if (me.isError || !me.data) body = <ErrorState message="Session expired. Please sign in again." onRetry={() => void logout("staff")} />;
  else if (requireAdmin && me.data.role !== "platform_admin")
    body = <ErrorState message="The ops dashboard requires the platform admin role." />;
  else body = <StaffCtx.Provider value={me.data}>{children}</StaffCtx.Provider>;
  return (
    <div className="min-h-screen">
      {header}
      <main className="mx-auto max-w-7xl px-4 py-6">{body}</main>
    </div>
  );
}
