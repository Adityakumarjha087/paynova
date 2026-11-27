import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RefundDialog } from "@/components/merchant/tabs";
import { MerchantLogin } from "@/components/merchant/login";
import { useSessions } from "@/lib/session-store";

vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }));

function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("merchant console", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs in with mobile + OTP and stores the PayNova session", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/auth/otp")) return json({ challenge_id: "c1", expires_at: "x", dev_otp: "123456" });
      return json({ access_token: "a", refresh_token: "r", new_user: false });
    });
    wrap(<MerchantLogin />);
    await userEvent.type(screen.getByLabelText("Mobile number"), "6000000002");
    await userEvent.click(screen.getByRole("button", { name: "Send OTP" }));
    expect(await screen.findByText("Demo OTP: 123456")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("OTP"), "123456");
    await userEvent.click(screen.getByRole("button", { name: "Verify and sign in" }));
    await waitFor(() => expect(useSessions.getState().sessions.psp?.access_token).toBe("a"));
  });

  it("rejects an invalid mobile number", async () => {
    wrap(<MerchantLogin />);
    await userEvent.type(screen.getByLabelText("Mobile number"), "12345");
    await userEvent.click(screen.getByRole("button", { name: "Send OTP" }));
    expect(screen.getByRole("alert")).toHaveTextContent("valid 10-digit");
  });

  it("refund dialog caps partial refunds and sends paise", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      json({ id: "rfnd_1", payment_id: "pay_1", amount: 5000, status: "processed", created_at: 1 }),
    );
    const onClose = vi.fn();
    const payment = { id: "pay_1", amount: 30000, status: "captured", method: "upi", flow: "collect", amount_refunded: 0, vpa: null, card_last4: null, bank: null, error_code: null, error_description: null, created_at: 1, captured_at: 1 };
    wrap(<RefundDialog payment={payment} onClose={onClose} />);
    await userEvent.click(screen.getByLabelText("Partial refund"));
    await userEvent.type(screen.getByLabelText("Refund amount (₹)"), "400");
    await userEvent.click(screen.getByRole("button", { name: "Confirm refund" }));
    expect(screen.getByRole("alert")).toHaveTextContent("At most");
    await userEvent.clear(screen.getByLabelText("Refund amount (₹)"));
    await userEvent.type(screen.getByLabelText("Refund amount (₹)"), "50");
    await userEvent.click(screen.getByRole("button", { name: "Confirm refund" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ amount: 5000 });
  });
});
