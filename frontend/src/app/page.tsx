import {
  ArrowRight,
  BadgeCheck,
  Building2,
  CreditCard,
  LayoutDashboard,
  Lock,
  MessageSquareText,
  Repeat2,
  ScanLine,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Store,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { DemoBanner, Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";

const entries = [
  { href: "/app", icon: Smartphone, tone: "from-teal-500 to-emerald-600", title: "PayNova app", body: "Mobile-first UPI app: onboard with OTP, link bank accounts, pay, collect, scan QR.", login: "Mobile 9876500001 · OTP 123456 · UPI PIN 1234" },
  { href: "/phone", icon: MessageSquareText, tone: "from-emerald-400 to-teal-600", title: "Demo phone (SMS)", body: "A simulated handset that receives every OTP, debit/credit alert and checkout receipt.", login: "Enter any demo mobile, e.g. 9876500001" },
  { href: "/bank/AURB", icon: Building2, tone: "from-indigo-500 to-violet-600", title: "Aurora Bank net-banking", body: "Simulated bank portal: statements with UPI UTRs, NEFT/IMPS, cards, UPI controls.", login: "Customer ID AURB100001 · Demo@1234 · OTP 123456" },
  { href: "/bank/MERB", icon: Building2, tone: "from-slate-700 to-blue-900", title: "Meridian Bank", body: "A second fictional bank with its own theme and customers.", login: "MERB100001 · Demo@1234" },
  { href: "/bank/KAVB", icon: Building2, tone: "from-green-600 to-orange-500", title: "Kaveri Co-operative Bank", body: "Third bank, for cross-bank transfers and settlement positions.", login: "KAVB100001 · Demo@1234" },
  { href: "/store", icon: ShoppingBag, tone: "from-amber-400 to-orange-500", title: "Demo Store", body: "A sample shop that integrates PayNova Checkout end to end.", login: "Use success@paynova or card 4111 1111 1111 1111" },
  { href: "/merchant", icon: Store, tone: "from-pink-500 to-rose-600", title: "Merchant console", body: "Orders, payments, refunds, settlements, API keys and webhook logs.", login: "Merchant mobile 6000000002 · OTP 123456" },
  { href: "/staff", icon: ShieldCheck, tone: "from-sky-500 to-blue-600", title: "Bank staff console", body: "Customers, freeze/unfreeze, deposits, switch transactions, dispute queue.", login: "staff.aurora@paynova.demo · Staff@1234" },
  { href: "/ops", icon: LayoutDashboard, tone: "from-fuchsia-500 to-purple-600", title: "Platform ops", body: "Volume, success rate, failure reasons, p95 latency, ledger health.", login: "ops@paynova.demo · Admin@1234" },
  { href: "/docs/gateway", icon: CreditCard, tone: "from-cyan-500 to-teal-600", title: "Gateway API docs", body: "Orders, payments, signatures, refunds and webhooks for PayNova Checkout.", login: "Sandbox keys from the merchant console" },
];

const features = [
  { icon: Zap, title: "A real switch, simulated", body: "INITIATED → DEBITED → CREDITED → SUCCESS, each step durable, with automatic reversals when a payee bank can't credit." },
  { icon: Lock, title: "Double-entry ledger", body: "Every rupee is a balanced journal entry, row-locked, checked by a database trigger. Concurrency-tested." },
  { icon: Repeat2, title: "Idempotent everywhere", body: "Retries return the same transaction. Collect approvals, AutoPay runs, captures and refunds included." },
  { icon: MessageSquareText, title: "SMS alerts and OTPs", body: "Bank-style debit/credit alerts and OTPs land on a demo phone — or a real handset with Twilio keys." },
];

/** A phone mockup of the PayNova home screen, drawn in CSS. Decorative. */
function HeroPhone() {
  const tiles = [
    ["from-teal-500 to-emerald-600", "Pay UPI"],
    ["from-sky-500 to-blue-600", "Mobile"],
    ["from-amber-400 to-orange-500", "Scan"],
    ["from-violet-500 to-indigo-600", "Bank"],
  ];
  const rows = [
    ["#f59e0b", "KM", "Kabir Mehta", "Lunch", "−₹249.00", false],
    ["#10b981", "AR", "Arjun Rao", "Cab share", "+₹75.00", true],
    ["#8b5cf6", "NS", "Nova Demo Store", "Clay mug", "−₹349.00", false],
  ] as const;
  return (
    <div aria-hidden className="relative mx-auto w-[280px] sm:w-[300px]">
      <div className="absolute -inset-10 -z-10 rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--brand)_35%,transparent),transparent)] blur-2xl" />
      <div className="animate-float rounded-[2.6rem] bg-gradient-to-b from-[#1f2b29] to-[#0b1211] p-2.5 shadow-[0_40px_80px_-30px_rgb(0_0_0/0.6)] ring-1 ring-white/10">
        <div className="overflow-hidden rounded-[2.1rem] bg-[#f3f7f6] text-[#0d1f1b]">
          <div className="relative flex justify-between px-5 pt-2.5 text-[9px] font-bold"><span>9:41</span><span className="absolute left-1/2 top-1.5 h-4 w-16 -translate-x-1/2 rounded-full bg-black" /><span>5G</span></div>
          <div className="p-3">
            <div className="bg-hero rounded-2xl p-3.5 text-white">
              <p className="text-[9px] text-white/75">Good to see you,</p>
              <p className="text-sm font-extrabold">Riya</p>
              <p className="mt-1 inline-block rounded-full bg-black/15 px-2 py-0.5 font-mono text-[8px]">riya@paynova</p>
              <div className="mt-3 flex items-end justify-between">
                <div><p className="text-[8px] uppercase tracking-wider text-white/70">Aurora Bank · XX0424</p><p className="text-lg font-extrabold">₹48,215.50</p></div>
                <span className="rounded-lg bg-white/15 px-2 py-1 text-[8px]">Balance<br /><b className="text-[10px]">₹1,250</b></span>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2">
              {tiles.map(([tone, label]) => (
                <div key={label} className="flex flex-col items-center gap-1 text-[8px] font-semibold">
                  <span className={`h-9 w-9 rounded-xl bg-gradient-to-br ${tone} shadow`} />
                  {label}
                </div>
              ))}
            </div>
            <div className="mt-3 rounded-2xl bg-white p-2 shadow-sm">
              {rows.map(([c, ini, n, note, amt, credit]) => (
                <div key={n} className="flex items-center gap-2 py-1.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full text-[8px] font-bold text-white" style={{ background: c }}>{ini}</span>
                  <span className="flex-1"><b className="block text-[9px]">{n}</b><span className="text-[8px] text-[#52635e]">{note}</span></span>
                  <b className={`text-[9px] ${credit ? "text-[#15803d]" : ""}`}>{amt}</b>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="absolute -left-14 -top-8 hidden w-48 rounded-2xl border border-white/40 bg-white/90 p-2.5 text-[10px] text-[#0d1f1b] shadow-xl backdrop-blur sm:block">
        <p className="flex items-center gap-1 font-bold"><MessageSquareText className="h-3 w-3 text-teal-600" /> AURB-ALERT</p>
        <p className="leading-snug">Aurora Bank: A/c XX0424 debited Rs 249.00 to kabir@paynova…</p>
      </div>
      <div className="absolute -right-8 bottom-24 hidden items-center gap-2 rounded-2xl bg-white/95 px-3 py-2 text-[11px] font-bold text-[#0d1f1b] shadow-xl sm:flex">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#15803d] text-white"><BadgeCheck className="h-4 w-4" /></span>
        Paid ₹249 · UTR 4058…
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <div className="bg-mesh min-h-screen overflow-x-hidden">
      <DemoBanner />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
        <Logo className="text-lg" />
        <nav aria-label="Site" className="flex items-center gap-1 text-sm">
          <Link href="/docs/gateway" className="hidden rounded-lg px-3 py-1.5 font-medium text-muted-foreground hover:text-foreground sm:inline">Docs</Link>
          <Link href="/phone" className="hidden rounded-lg px-3 py-1.5 font-medium text-muted-foreground hover:text-foreground sm:inline">Demo phone</Link>
          <ThemeToggle />
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-16">
        <section className="grid items-center gap-12 py-8 sm:py-14 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" /> UPI-style payments, end to end — simulated
            </p>
            <h1 className="mt-4 max-w-3xl text-4xl font-extrabold leading-[1.08] tracking-tight sm:text-6xl">
              Payments that feel <span className="text-gradient">instant</span>, on a ledger that never lies.
            </h1>
            <p className="mt-5 max-w-xl text-base text-muted-foreground sm:text-lg">
              A payments app, a central switch, three fictional banks and a checkout gateway — all on one double-entry ledger. PayNova
              mirrors the real flow: app → switch → payer bank debit → payee bank credit → SMS alerts. Every rupee here is pretend.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/app" className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-b from-[color-mix(in_oklab,var(--primary),white_10%)] to-primary px-5 py-3 font-bold text-primary-foreground shadow-[var(--shadow-glow)] transition hover:brightness-110">
                Open the PayNova app <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              <Link href="/store" className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-5 py-3 font-bold shadow-sm transition hover:border-primary/40">
                <ShoppingBag className="h-4 w-4" aria-hidden /> Try the Demo Store
              </Link>
              <Link href="/phone" className="inline-flex items-center gap-2 rounded-xl px-3 py-3 font-bold text-primary hover:underline">
                <MessageSquareText className="h-4 w-4" aria-hidden /> Demo phone
              </Link>
            </div>
            <dl className="mt-8 grid max-w-md grid-cols-3 gap-4 text-sm">
              {[["3", "fictional banks"], ["0", "real rupees"], ["≤2s", "end-to-end"]].map(([v, l]) => (
                <div key={l} className="rounded-2xl border border-border bg-card/70 p-3 shadow-[var(--shadow-soft)]">
                  <dt className="sr-only">{l}</dt>
                  <dd className="text-2xl font-extrabold tracking-tight">{v}</dd>
                  <dd className="text-xs text-muted-foreground">{l}</dd>
                </div>
              ))}
            </dl>
          </div>
          <HeroPhone />
        </section>

        <section aria-labelledby="features-h" className="py-8">
          <h2 id="features-h" className="sr-only">Under the hood</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {features.map(({ icon: Icon, title, body }) => (
              <div key={title} className="rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-soft)]">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="h-5 w-5" aria-hidden /></span>
                <h3 className="mt-3 font-bold">{title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="py-8">
          <div className="bg-hero relative overflow-hidden rounded-[2rem] p-6 text-white sm:p-10">
            <div className="grid gap-6 sm:grid-cols-3">
              {[
                [Smartphone, "1 · Pay", "Verify the payee's name, enter the amount, confirm with your UPI PIN."],
                [ScanLine, "2 · Switch", "PayNova routes it: debit your bank, credit theirs, UTR for both."],
                [MessageSquareText, "3 · Alert", "Both banks text an alert; the receipt lands in the app and on the demo phone."],
              ].map(([Icon, t, b]) => {
                const I = Icon as typeof Smartphone;
                return (
                  <div key={t as string}>
                    <I className="h-6 w-6 text-[#ffd27a]" aria-hidden />
                    <p className="mt-2 text-lg font-extrabold">{t as string}</p>
                    <p className="text-sm text-white/80">{b as string}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section aria-labelledby="entries-h" className="py-8">
          <h2 id="entries-h" className="mb-1 text-2xl font-extrabold tracking-tight">Explore the ecosystem</h2>
          <p className="mb-5 text-sm text-muted-foreground">Each entry point is a separate app in the simulation. Demo logins are shown on the cards.</p>
          <div aria-label="Demo entry points" role="list" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {entries.map(({ href, icon: Icon, tone, title, body, login }) => (
              <Link role="listitem" key={href} href={href} className="group relative overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-soft)] transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[var(--shadow-lift)]">
                <span className={`flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br ${tone} text-white shadow-md`}><Icon className="h-5 w-5" aria-hidden /></span>
                <h3 className="mt-3 flex items-center gap-1 font-bold group-hover:text-primary">{title} <ArrowRight className="h-4 w-4 -translate-x-1 opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100" aria-hidden /></h3>
                <p className="mt-1 text-sm text-muted-foreground">{body}</p>
                <p className="mt-3 rounded-lg bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">{login}</p>
              </Link>
            ))}
          </div>
        </section>
      </main>
      <footer className="border-t border-border py-6 text-center text-xs text-muted-foreground">
        PayNova is a portfolio simulation. Bank names, IFSC codes and accounts are fictional.
      </footer>
    </div>
  );
}
