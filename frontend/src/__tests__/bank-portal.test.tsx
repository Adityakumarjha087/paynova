import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BankLogin } from "@/components/bank/bank-login";
import { useSessions } from "@/lib/session-store";

vi.mock("sonner", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("BankLogin", () => {
  beforeEach(() => {
    useSessions.setState({ sessions: {} });
    vi.restoreAllMocks();
  });

  it("signs in with password then OTP and stores a bank-scoped session", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce(() => json({ challenge_id: "c1", expires_at: "x", dev_otp: "123456", mobile_hint: "XXXXXX0001" }))
      .mockImplementationOnce(() => json({ access_token: "a", refresh_token: "r" }));
    const done = vi.fn();
    wrap(<BankLogin code="AURB" bankName="Aurora Bank" onDone={done} />);
    await userEvent.type(screen.getByLabelText("Customer ID"), "AURB100001");
    await userEvent.type(screen.getByLabelText("Password"), "Demo@1234");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/XXXXXX0001/)).toBeInTheDocument();
    expect(screen.getByText("123456")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("OTP"), "123456");
    await userEvent.click(screen.getByRole("button", { name: "Verify & sign in" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(useSessions.getState().sessions["bank:AURB"]?.access_token).toBe("a");
    const firstCall = fetchMock.mock.calls[0]!;
    expect(String(firstCall[0])).toContain("/api/bank/AURB/auth/login");
    expect(JSON.parse(String((firstCall[1] as RequestInit).body))).toEqual({ customer_id: "AURB100001", password: "Demo@1234" });
  });

  it("shows the API error on bad credentials", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementationOnce(() =>
      json({ error: { code: "unauthorized", message: "Customer ID or password is incorrect" } }, 401),
    );
    wrap(<BankLogin code="MERB" bankName="Meridian Bank" />);
    await userEvent.type(screen.getByLabelText("Customer ID"), "MERB1");
    await userEvent.type(screen.getByLabelText("Password"), "wrongpass");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("incorrect");
    expect(useSessions.getState().sessions["bank:MERB"]).toBeUndefined();
  });
});

describe("safeReturn", () => {
  it("allows only same-site relative paths", async () => {
    const { safeReturn } = await import("@/components/bank/pay");
    expect(safeReturn("/checkout/order_1?key_id=k")).toBe("/checkout/order_1?key_id=k");
    expect(safeReturn("//evil.example")).toBeNull();
    expect(safeReturn("https://evil.example")).toBeNull();
    expect(safeReturn("/\\evil.example")).toBeNull();
    expect(safeReturn(null)).toBeNull();
  });
});
