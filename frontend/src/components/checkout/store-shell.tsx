import { ShieldCheck, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { DemoBanner } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";

export function StoreShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-mesh min-h-screen">
      <DemoBanner />
      <header className="sticky top-0 z-30 border-b border-border/70 glass">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/store" className="flex items-center gap-2.5 rounded-xl font-bold tracking-tight">
            <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#f2a71b] to-[#d9480f] text-white shadow-md">
              <ShoppingBag className="h-5 w-5" />
            </span>
            Nova Demo Store
          </Link>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="hidden items-center gap-1.5 rounded-full border border-border/70 bg-card/70 px-2.5 py-1 font-semibold sm:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5 text-success" aria-hidden /> Payments by PayNova Checkout (sandbox)
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:py-10">{children}</main>
    </div>
  );
}
