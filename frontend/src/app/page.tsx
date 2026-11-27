import { ArrowRight, Building2, CreditCard, LayoutDashboard, ShieldCheck, ShoppingBag, Smartphone, Store } from "lucide-react";
import Link from "next/link";
import { DemoBanner, Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";

const entries = [
  { href: "/app", icon: Smartphone, title: "PayNova app", body: "Mobile-first UPI app: onboard with OTP, link bank accounts, pay, collect, scan QR.", login: "Mobile 9876500001 · OTP 123456 · UPI PIN 1234" },
  { href: "/bank/AURB", icon: Building2, title: "Aurora Bank net-banking", body: "Simulated bank portal: statements with UPI UTRs, NEFT/IMPS, cards, UPI controls.", login: "Customer ID AURB100001 · Demo@1234 · OTP 123456" },
  { href: "/bank/MERB", icon: Building2, title: "Meridian Bank", body: "A second fictional bank with its own theme and customers.", login: "MERB100001 · Demo@1234" },
  { href: "/bank/KAVB", icon: Building2, title: "Kaveri Co-operative Bank", body: "Third bank, for cross-bank transfers and settlement positions.", login: "KAVB100001 · Demo@1234" },
  { href: "/store", icon: ShoppingBag, title: "Demo Store", body: "A sample shop that integrates PayNova Checkout end to end.", login: "Use success@paynova or card 4111 1111 1111 1111" },
  { href: "/merchant", icon: Store, title: "Merchant console", body: "Orders, payments, refunds, settlements, API keys and webhook logs.", login: "Merchant mobile 6000000002 · OTP 123456" },
  { href: "/staff", icon: ShieldCheck, title: "Bank staff console", body: "Customers, freeze/unfreeze, deposits, switch transactions, dispute queue.", login: "staff.aurora@paynova.demo · Staff@1234" },
  { href: "/ops", icon: LayoutDashboard, title: "Platform ops", body: "Volume, success rate, failure reasons, p95 latency, ledger health.", login: "ops@paynova.demo · Admin@1234" },
  { href: "/docs/gateway", icon: CreditCard, title: "Gateway API docs", body: "Orders, payments, signatures, refunds and webhooks for PayNova Checkout.", login: "Sandbox keys from the merchant console" },
];

export default function Home() {
  return (
    <div className="min-h-screen">
      <DemoBanner />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
        <Logo className="text-lg" />
        <ThemeToggle />
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-16">
        <section className="py-10 sm:py-16">
          <p className="text-sm font-medium text-primary">UPI-style payments, end to end — simulated</p>
          <h1 className="mt-2 max-w-3xl text-3xl font-bold tracking-tight sm:text-5xl">
            A payments app, a central switch, three banks and a checkout gateway on one double-entry ledger.
          </h1>
          <p className="mt-4 max-w-2xl text-muted-foreground">
            PayNova mirrors the real flow — app → switch → payer bank debit → payee bank credit → callbacks — with idempotent
            requests, automatic reversals and row-locked balances. Every rupee here is pretend.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/app" className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 font-medium text-primary-foreground hover:opacity-90">
              Open the PayNova app <ArrowRight className="h-4 w-4" />
            </Link>
            <Link href="/store" className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-5 py-2.5 font-medium hover:bg-muted">
              Try the Demo Store
            </Link>
          </div>
        </section>
        <section aria-label="Demo entry points" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {entries.map(({ href, icon: Icon, title, body, login }) => (
            <Link key={href} href={href} className="group rounded-xl border border-border bg-card p-5 transition hover:border-primary hover:shadow-md">
              <Icon className="h-6 w-6 text-primary" aria-hidden />
              <h2 className="mt-3 font-semibold group-hover:text-primary">{title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{body}</p>
              <p className="mt-3 rounded-md bg-muted px-2 py-1 font-mono text-xs text-muted-foreground">{login}</p>
            </Link>
          ))}
        </section>
      </main>
      <footer className="border-t border-border py-6 text-center text-xs text-muted-foreground">
        PayNova is a portfolio simulation. Bank names, IFSC codes and accounts are fictional.
      </footer>
    </div>
  );
}
