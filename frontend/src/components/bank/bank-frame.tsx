"use client";

import { useQuery } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { createContext, useContext } from "react";
import { BankMark, DemoBanner } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { logout, publicApi } from "@/lib/api";
import { useSession } from "@/lib/session-store";
import { cn } from "@/lib/utils";
import type { BankInfo } from "./bank-types";
import { BankLogin } from "./bank-login";

const BankCtx = createContext<BankInfo | null>(null);

export function useBank(): BankInfo {
  const b = useContext(BankCtx);
  if (!b) throw new Error("useBank outside BankFrame");
  return b;
}

const NAV = [
  ["", "Dashboard"],
  ["/statement", "Statement"],
  ["/transfer", "Fund transfer"],
  ["/cards", "Cards"],
  ["/upi", "UPI"],
  ["/profile", "Profile"],
] as const;

/** Themed chrome for a simulated bank's net-banking site. */
export function BankFrame({ children }: { children: React.ReactNode }) {
  const params = useParams<{ bankCode: string }>();
  const code = (params.bankCode ?? "").toUpperCase();
  const pathname = usePathname();
  const session = useSession(`bank:${code}`);
  const info = useQuery({
    queryKey: ["bank-info", code],
    queryFn: () => publicApi<BankInfo>(`/api/bank/${code}/info`),
  });

  if (info.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (info.isError || !info.data) {
    return (
      <div className="mx-auto max-w-md p-10">
        <ErrorState message="This bank does not exist in the simulation." />
      </div>
    );
  }
  const bank = info.data;
  const base = `/bank/${code}`;
  const isPay = pathname?.includes("/pay/");
  return (
    <BankCtx.Provider value={bank}>
      <div data-bank={bank.theme} className="min-h-screen bg-background">
        <DemoBanner />
        <header className="bg-brand text-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
            <div className="flex flex-col">
              <BankMark theme={bank.theme} name={bank.name} className="text-lg" />
              <span className="text-xs opacity-80">{bank.tagline}</span>
            </div>
            <div className="flex items-center gap-1">
              <ThemeToggle />
              {session && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-white hover:bg-white/15"
                  onClick={() => void logout(`bank:${code}`)}
                >
                  <LogOut className="h-4 w-4" /> Log out
                </Button>
              )}
            </div>
          </div>
          {session && !isPay && (
            <nav aria-label="Net-banking" className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pb-2">
              {NAV.map(([href, label]) => {
                const target = base + href;
                const active = href === "" ? pathname === base : pathname?.startsWith(target);
                return (
                  <Link
                    key={href}
                    href={target}
                    className={cn(
                      "whitespace-nowrap rounded-md px-3 py-1.5 text-sm",
                      active ? "bg-white text-brand font-medium" : "text-white/90 hover:bg-white/15",
                    )}
                  >
                    {label}
                  </Link>
                );
              })}
            </nav>
          )}
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
      </div>
    </BankCtx.Provider>
  );
}

/** Renders the login card until the customer has a session at this bank. */
export function BankAuthed({ children }: { children: React.ReactNode }) {
  const bank = useBank();
  const session = useSession(`bank:${bank.code}`);
  if (!session) return <BankLogin code={bank.code} bankName={bank.name} />;
  return <>{children}</>;
}
