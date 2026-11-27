"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  BarChart3,
  FileClock,
  Landmark,
  LockKeyhole,
  LogOut,
  Scale,
  ShieldCheck,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { DemoBanner, Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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

const LOGIN_POINTS: [LucideIcon, string][] = [
  [Users, "Bank staff see only their own bank"],
  [Scale, "Every action lands in the audit log"],
  [BarChart3, "Platform ops get network-wide metrics"],
];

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
    <Card className="mx-auto mt-2 grid w-full max-w-4xl overflow-hidden sm:mt-8 md:grid-cols-[1.05fr_1fr]">
      <div className="bg-hero relative hidden flex-col justify-between gap-10 overflow-hidden p-8 text-white md:flex">
        <div aria-hidden className="bg-dots absolute inset-0 opacity-25" />
        <div aria-hidden className="animate-float absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10 blur-2xl" />
        <div className="relative">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Restricted access
          </span>
          <p className="mt-5 text-3xl font-bold leading-tight tracking-tight">Operations,<br />reconciled.</p>
          <p className="mt-3 max-w-xs text-sm text-white/80">
            Customers, switch traffic, disputes and ledger health for the simulated banks, in one console.
          </p>
        </div>
        <ul className="relative space-y-3 text-sm text-white/90">
          {LOGIN_POINTS.map(([Icon, text]) => (
            <li key={text} className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 ring-1 ring-white/20">
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              {text}
            </li>
          ))}
        </ul>
      </div>
      <div className="p-6 sm:p-8">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <LockKeyhole className="h-5 w-5" aria-hidden />
        </span>
        <h1 className="mt-4 text-xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">For simulated bank staff and platform operators.</p>
        <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="staff-email">Email</Label>
            <Input id="staff-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="staff-password">Password</Label>
            <Input id="staff-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          {error && (
            <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </Button>
          <div className="rounded-xl border border-dashed border-border bg-muted/50 p-3 text-xs text-muted-foreground">
            <p className="font-semibold text-foreground/80">Demo credentials</p>
            <p className="mt-1 break-all font-mono">staff.aurora@paynova.demo / Staff@1234</p>
            <p className="break-all font-mono">ops@paynova.demo / Admin@1234</p>
          </div>
        </form>
      </div>
    </Card>
  );
}

type NavItem = readonly [href: string, label: string, icon: LucideIcon];

const STAFF_NAV: NavItem[] = [
  ["/staff", "Customers", Users],
  ["/staff/new", "Open account", UserPlus],
  ["/staff/transactions", "Transactions", ArrowLeftRight],
  ["/staff/disputes", "Disputes", Scale],
  ["/staff/audit", "Audit log", FileClock],
];

function isActive(href: string, pathname: string | null) {
  if (href === "/staff") return pathname === href || !!pathname?.startsWith("/staff/customers");
  return !!pathname?.startsWith(href);
}

function NavLinks({ items, pathname, compact }: { items: NavItem[]; pathname: string | null; compact?: boolean }) {
  return (
    <>
      {items.map(([href, label, Icon]) => {
        const active = isActive(href, pathname);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group flex items-center gap-2.5 whitespace-nowrap rounded-xl text-sm font-medium transition-colors",
              compact ? "px-3 py-1.5" : "px-3 py-2.5",
              active
                ? "bg-primary text-primary-foreground shadow-[var(--shadow-glow)]"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className={cn("h-4 w-4 shrink-0", !active && "group-hover:text-primary")} aria-hidden />
            {label}
          </Link>
        );
      })}
    </>
  );
}

export function StaffShell({ children, requireAdmin = false }: { children: React.ReactNode; requireAdmin?: boolean }) {
  const session = useSession("staff");
  const pathname = usePathname();
  const me = useQuery({
    queryKey: ["staff-me", session?.access_token.slice(-12)],
    queryFn: () => staffApi<StaffMe>("/api/staff/me"),
    enabled: !!session,
  });
  const signedIn = !!session && !!me.data;
  const nav: NavItem[] = me.data?.role === "platform_admin" ? [...STAFF_NAV, ["/ops", "Ops dashboard", BarChart3]] : STAFF_NAV;
  const consoleLabel = requireAdmin ? "Platform ops" : "Bank staff console";

  let body: React.ReactNode;
  if (!session) body = <StaffLogin title={requireAdmin ? "Platform ops sign in" : undefined} />;
  else if (me.isLoading) body = <div className="flex justify-center p-10"><Spinner /></div>;
  else if (me.isError || !me.data) body = <ErrorState message="Session expired. Please sign in again." onRetry={() => void logout("staff")} />;
  else if (requireAdmin && me.data.role !== "platform_admin")
    body = <ErrorState message="The ops dashboard requires the platform admin role." />;
  else body = <StaffCtx.Provider value={me.data}>{children}</StaffCtx.Provider>;

  return (
    <div className="bg-mesh min-h-screen">
      <DemoBanner />
      <div className="flex">
        {signedIn && me.data && (
          <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-border bg-card/70 backdrop-blur lg:flex">
            <div className="px-5 pb-4 pt-5">
              <Logo />
              <span className="mt-3 flex w-fit items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                {requireAdmin ? <BarChart3 className="h-3 w-3" aria-hidden /> : <Landmark className="h-3 w-3" aria-hidden />}
                {consoleLabel}
              </span>
            </div>
            <nav aria-label="Console" className="flex flex-1 flex-col gap-1 overflow-y-auto px-3">
              <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Workspace</p>
              <NavLinks items={nav} pathname={pathname} />
            </nav>
            <div className="m-3 flex items-center gap-3 rounded-2xl border border-border bg-background/60 p-3">
              <Avatar name={me.data.full_name} seed={me.data.email} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{me.data.full_name}</p>
                <p className="truncate text-xs text-muted-foreground">{me.data.bank_name ?? "All banks"}</p>
              </div>
            </div>
          </aside>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="glass sticky top-0 z-30 border-b border-border/70">
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
              <div className={cn("flex min-w-0 items-center gap-3", signedIn && "lg:hidden")}>
                <Logo />
                <span className="hidden truncate rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold sm:inline">{consoleLabel}</span>
              </div>
              {signedIn && me.data && (
                <div className="hidden min-w-0 lg:block">
                  <p className="text-xs text-muted-foreground">Signed in as</p>
                  <p className="truncate text-sm font-semibold">
                    {me.data.full_name} <span className="font-normal text-muted-foreground">· {me.data.bank_name ?? "All banks"}</span>
                  </p>
                </div>
              )}
              <div className="flex shrink-0 items-center gap-1">
                <ThemeToggle />
                {session && (
                  <Button variant="ghost" size="sm" onClick={() => void logout("staff")}>
                    <LogOut className="h-4 w-4" aria-hidden /> Log out
                  </Button>
                )}
              </div>
            </div>
            {signedIn && (
              <nav aria-label="Console sections" className="flex gap-1 overflow-x-auto px-4 pb-2 sm:px-6 lg:hidden">
                <NavLinks items={nav} pathname={pathname} compact />
              </nav>
            )}
          </header>
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{body}</main>
        </div>
      </div>
    </div>
  );
}
