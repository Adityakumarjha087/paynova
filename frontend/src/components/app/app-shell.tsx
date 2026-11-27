"use client";

import { ArrowLeft, Bell, History, Home, MessageSquareText, ScanLine, Send, User } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { DemoBanner, Logo } from "@/components/brand";
import { SmsToaster } from "@/components/sms/sms-toast";
import { ThemeToggle } from "@/components/theme-toggle";
import { useMe, useNotifications, useRealtime } from "@/lib/psp-hooks";
import { useSession } from "@/lib/session-store";
import { cn } from "@/lib/utils";

const PUBLIC = ["/app/login"];
const NAV = [
  { href: "/app", label: "Home", icon: Home },
  { href: "/app/pay", label: "Pay", icon: Send },
  { href: "/app/scan", label: "Scan", icon: ScanLine },
  { href: "/app/history", label: "History", icon: History },
  { href: "/app/profile", label: "Profile", icon: User },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const session = useSession("psp");
  const [hydrated, setHydrated] = useState(false);
  const isPublic = PUBLIC.includes(pathname);
  const me = useMe();
  const notes = useNotifications();
  useRealtime();

  useEffect(() => setHydrated(true), []);
  useEffect(() => {
    if (hydrated && !session && !isPublic) router.replace("/app/login");
  }, [hydrated, session, isPublic, router]);
  useEffect(() => {
    if (me.data && !me.data.onboarded && pathname !== "/app/onboarding") router.replace("/app/onboarding");
  }, [me.data, pathname, router]);

  const bare = isPublic || pathname === "/app/onboarding";
  if (!hydrated || (!session && !isPublic)) {
    return <div className="bg-mesh min-h-screen" aria-busy="true" />;
  }
  return (
    <div className="bg-mesh flex min-h-screen flex-col">
      <DemoBanner />
      <div className="relative mx-auto flex w-full max-w-md flex-1 flex-col bg-background sm:my-6 sm:overflow-hidden sm:rounded-[2rem] sm:border sm:border-border sm:shadow-[0_30px_80px_-30px_rgb(11_110_98/0.45)]">
        <header className="glass no-print sticky top-0 z-20 flex items-center justify-between border-b border-border/60 px-4 py-2.5">
          <Link href="/app" aria-label="PayNova home" className="rounded-lg">
            <Logo />
          </Link>
          <div className="flex items-center gap-1">
            {!bare && (
              <Link href="/app/sms" aria-label="Demo phone SMS inbox" className="rounded-xl p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground">
                <MessageSquareText className="h-5 w-5" aria-hidden />
              </Link>
            )}
            {!bare && (
              <Link href="/app/notifications" aria-label={`Notifications${notes.data?.unread ? `, ${notes.data.unread} unread` : ""}`} className="relative rounded-xl p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground">
                <Bell className="h-5 w-5" aria-hidden />
                {!!notes.data?.unread && (
                  <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-bold leading-4 text-white ring-2 ring-background">
                    {notes.data.unread}
                  </span>
                )}
              </Link>
            )}
            <ThemeToggle />
          </div>
        </header>
        <main className="flex-1 px-4 pb-28 pt-4">{children}</main>
        {!bare && <SmsToaster />}
        {!bare && (
          <nav aria-label="Primary" className="no-print sticky bottom-0 bg-background/95 backdrop-blur-xl shadow-[0_-8px_24px_-16px_rgb(0_0_0/0.25)] z-20 grid grid-cols-5 items-end border-t border-border/60 px-1 pb-[max(env(safe-area-inset-bottom),0.25rem)]">
            {NAV.map(({ href, label, icon: Icon }) => {
              const active = href === "/app" ? pathname === "/app" : pathname.startsWith(href);
              if (href === "/app/scan") {
                return (
                  <Link key={href} href={href} aria-current={active ? "page" : undefined} className="group flex flex-col items-center gap-1 pb-1.5 text-[11px] font-semibold text-foreground">
                    <span className="-mt-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--hero-via)] to-[var(--hero-to)] text-white shadow-[var(--shadow-glow)] ring-4 ring-background transition group-hover:scale-105 group-active:scale-95">
                      <Icon className="h-6 w-6" aria-hidden />
                    </span>
                    {label}
                  </Link>
                );
              }
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn("relative flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors", active ? "text-primary" : "text-muted-foreground hover:text-foreground")}
                >
                  <Icon className="h-5 w-5" aria-hidden strokeWidth={active ? 2.4 : 2} />
                  {label}
                  {active && <span aria-hidden className="absolute top-0 h-1 w-8 rounded-b-full bg-primary" />}
                </Link>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}

export function BackHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  const router = useRouter();
  return (
    <div className="mb-4 flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => router.back()} aria-label="Go back" className="no-print flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-card shadow-sm transition hover:bg-muted">
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </button>
        <h1 className="text-lg font-bold tracking-tight">{title}</h1>
      </div>
      {children}
    </div>
  );
}
