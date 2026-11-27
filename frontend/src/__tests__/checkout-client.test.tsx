import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CheckoutClient } from "@/components/checkout/checkout-client";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }));
vi.mock("@/components/qr-code", () => ({ QrCode: ({ label }: { label: string }) => <div>{label}</div> }));

const view = {
  order: { id: "order_1", amount: 34900, amount_paid: 0, amount_due: 34900, currency: "INR", receipt: "store-mug", status: "created", attempts: 0, notes: {}, purpose: "merchant", created_at: 1 },
  merchant: { name: "Nova Demo Store", vpa: "demostore@paynova", category: "shopping" },
  upi_intent: "upi://pay?pa=demostore@paynova&pn=Nova&am=349.00&cu=INR",
  payments: [],
  test_values: { upi: ["success@paynova"], cards: {}, otp: "123456" },
};

function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

function renderCheckout(callback: string | null = "/store/success") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CheckoutClient orderId="order_1" keyId="pn_test_k" callbackUrl={callback} />
    </QueryClientProvider>,
  );
}

describe("CheckoutClient", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    push.mockReset();
  });

  it("pays with a sandbox UPI ID and redirects with the signature", async () => {
    const captured = { id: "pay_1", order_id: "order_1", amount: 34900, status: "captured", method: "upi", flow: "collect", amount_refunded: 0, vpa: "success@paynova", card_last4: null, bank: null, error_code: null, error_description: null, created_at: 1, captured_at: 2, signature: "sig" };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/pay")) return json(captured);
      if (url.includes("/checkout/payments/")) return json(captured);
      return json(view);
    });
    renderCheckout();
    expect(await screen.findByText("Nova Demo Store")).toBeInTheDocument();
    expect(screen.getByText("Sandbox — no real money. Test values only.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "success@paynova" }));
    expect(screen.getByLabelText("Your UPI ID")).toHaveValue("success@paynova");
    await userEvent.click(screen.getByRole("button", { name: "Verify and pay" }));
    expect(await screen.findByText("Payment successful")).toBeInTheDocument();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/store/success?order_id=order_1&payment_id=pay_1&signature=sig"), { timeout: 3000 });
    const payCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/pay"));
    expect(JSON.parse(String(payCall?.[1]?.body))).toEqual({ method: "upi_collect", vpa: "success@paynova" });
  });

  it("shows the failure reason and lets the payer retry", async () => {
    const failed = { id: "pay_2", amount: 34900, status: "failed", method: "card", flow: "otp", amount_refunded: 0, vpa: null, card_last4: "0002", bank: null, error_code: "card_declined", error_description: "Payment was declined (sandbox failure)", created_at: 1, captured_at: null };
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/pay") || url.includes("/checkout/payments/")) return json(failed);
      return json(view);
    });
    renderCheckout(null);
    await screen.findByText("Nova Demo Store");
    await userEvent.click(screen.getByRole("tab", { name: "Card" }));
    await userEvent.type(screen.getByLabelText("Card number"), "4000000000000002");
    await userEvent.type(screen.getByLabelText("Expiry (MM/YY)"), "1230");
    await userEvent.type(screen.getByLabelText("CVV"), "123");
    await userEvent.click(screen.getByRole("button", { name: "Pay with card" }));
    expect(await screen.findByText("Payment was declined (sandbox failure)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows an error state for unknown orders", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => json({ error: { code: "not_found", message: "Order not found" } }, 404));
    renderCheckout();
    expect(await screen.findByText("Order not found")).toBeInTheDocument();
  });
});
