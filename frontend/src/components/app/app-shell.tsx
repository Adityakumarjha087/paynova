"use client";

import { Bell, History, Home, QrCode, Send, User } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { DemoBanner, Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { useMe, useNotifications, useRealtime } from "@/lib/psp-hooks";
import { useSession } from "@/lib/session-store";
import { cn } from "@/lib/utils";

const PUBLIC = ["/app/login"];
const NAV = [
  { href: "/app", label: "Home", icon: Home },
  { href: "/app/pay", label: "Pay", icon: Send },
  { href: "/app/scan", label: "Scan", icon: QrCode },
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
    return <div className="min-h-screen" aria-busy="true" />;
  }
  return (
    <div className="flex min-h-screen flex-col">
      <DemoBanner />
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col bg-background sm:my-4 sm:rounded-3xl sm:border sm:border-border sm:shadow-xl">
        <header className="no-print sticky top-0 z-10 flex items-center justify-between border-b border-border bg-background/90 px-4 py-3 backdrop-blur sm:rounded-t-3xl">
          <Link href="/app" aria-label="PayNova home">
            <Logo />
          </Link>
          <div className="flex items-center gap-1">
            {!bare && (
              <Link href="/app/notifications" aria-label={`Notifications${notes.data?.unread ? `, ${notes.data.unread} unread` : ""}`} className="relative rounded-md p-2 hover:bg-muted">
                <Bell className="h-5 w-5" />
                {!!notes.data?.unread && (
                  <span className="absolute right-1 top-1 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-bold text-white">
                    {notes.data.unread}
                  </span>
                )}
              </Link>
            )}
            <ThemeToggle />
          </div>
        </header>
        <main className="flex-1 px-4 pb-24 pt-4">{children}</main>
        {!bare && (
          <nav aria-label="Primary" className="no-print sticky bottom-0 grid grid-cols-5 border-t border-border bg-card/95 backdrop-blur sm:rounded-b-3xl">
            {NAV.map(({ href, label, icon: Icon }) => {
              const active = href === "/app" ? pathname === "/app" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn("flex flex-col items-center gap-0.5 py-2.5 text-xs", active ? "text-primary" : "text-muted-foreground")}
                >
                  <Icon className="h-5 w-5" aria-hidden />
                  {label}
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
        <button type="button" onClick={() => router.back()} aria-label="Go back" className="no-print rounded-md px-2 py-1 text-lg hover:bg-muted">
          ←
        </button>
        <h1 className="text-lg font-semibold">{title}</h1>
      </div>
      {children}
    </div>
  );
}
