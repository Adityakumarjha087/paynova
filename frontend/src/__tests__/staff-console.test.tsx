import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MetricsPanels, type Metrics } from "@/components/staff/ops-dashboard";
import { StaffLogin } from "@/components/staff/staff-shell";
import { TxnTable } from "@/components/staff/staff-views";
import { useSessions } from "@/lib/session-store";
import type { Txn } from "@/lib/types";

vi.mock("sonner", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ usePathname: () => "/staff", useRouter: () => ({ push: vi.fn() }) }));

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = RO as unknown as typeof ResizeObserver;

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const txn: Txn = {
  id: "t1",
  utr: "412345678901",
  rrn: "1",
  type: "PAY",
  channel: "upi",
  status: "REVERSED",
  amount_paise: 30000,
  note: null,
  category: null,
  direction: null,
  payer_name: "Riya Sharma",
  payer_vpa: "riya@paynova",
  payee_name: "Kabir Rao",
  payee_vpa: "kabir@paynova",
  payer_bank: "AURB",
  payee_bank: "KAVB",
  failure_code: "U12",
  failure_reason: "Payee bank could not credit",
  risk_score: 0,
  latency_ms: 300,
  created_at: "2026-11-20T10:00:00Z",
  completed_at: null,
};

describe("staff console", () => {
  beforeEach(() => {
    useSessions.setState({ sessions: {} });
    vi.restoreAllMocks();
  });

  it("logs a staff member in", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: "s", refresh_token: "r" }), { status: 200 }),
    );
    wrap(<StaffLogin />);
    await userEvent.type(screen.getByLabelText("Email"), "Staff.Aurora@paynova.demo");
    await userEvent.type(screen.getByLabelText("Password"), "Staff@1234");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(useSessions.getState().sessions.staff?.access_token).toBe("s"));
  });

  it("renders reversals with their response code", () => {
    render(<TxnTable txns={[txn]} />);
    expect(screen.getByText("412345678901")).toBeInTheDocument();
    expect(screen.getByText(/U12: Payee bank/)).toBeInTheDocument();
    expect(screen.getByText("reversed")).toBeInTheDocument();
  });

  it("shows ops KPIs", () => {
    const m: Metrics = {
      days: 30,
      total: 1200,
      success: 1110,
      value_paise: 12345600,
      success_rate: 92.5,
      p95_latency_ms: 480.2,
      p50_latency_ms: 210,
      per_day: [{ date: "2026-11-01T00:00:00+00:00", count: 40, success: 37, value_paise: 1000 }],
      failure_reasons: [{ code: "U30", reason: "Insufficient", count: 12 }],
      top_banks: [{ bank: "AURB", count: 500, success_rate: 93.1, value_paise: 100 }],
      by_type: { PAY: 900, COLLECT: 300 },
      hourly: [{ hour: 13, count: 80 }],
    };
    render(<MetricsPanels m={m} />);
    expect(screen.getByText("92.5%")).toBeInTheDocument();
    expect(screen.getByText("480 ms")).toBeInTheDocument();
    expect(screen.getByText("1,200")).toBeInTheDocument();
    expect(screen.getByText("Failure reasons")).toBeInTheDocument();
  });
});
