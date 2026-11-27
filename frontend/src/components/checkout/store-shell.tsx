import { ShoppingBag } from "lucide-react";
import Link from "next/link";
import { DemoBanner } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";

export function StoreShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <DemoBanner />
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link href="/store" className="flex items-center gap-2 font-semibold">
            <ShoppingBag className="h-5 w-5 text-brand-2" aria-hidden />
            Nova Demo Store
          </Link>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="hidden sm:inline">Payments by PayNova Checkout (sandbox)</span>
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
    </div>
  );
}
