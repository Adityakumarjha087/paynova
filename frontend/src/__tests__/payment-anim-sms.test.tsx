import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PaymentDeclined, PaymentProcessing, PaymentResult } from "@/components/app/payment-result";
import { CountUp, MoneyFlow, OutcomeMark, hopsFromEvents } from "@/components/motion/payment-anim";
import { PhoneInbox } from "@/components/sms/phone-inbox";
import { SmsToast } from "@/components/sms/sms-toast";
import { rupees } from "@/lib/format";
import { extractOtp, groupThreads, senderName, type SmsMessage } from "@/lib/sms";
import type { Txn } from "@/lib/types";

vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));

const txn = (over: Partial<Txn>): Txn => ({
  id: "t1", utr: "405812345678", rrn: "1", type: "PAY", channel: "upi", status: "SUCCESS", amount_paise: 24900, note: "Lunch",
  category: "food", direction: "debit", payer_name: "Riya Sharma", payer_vpa: "riya@paynova", payee_name: "Kabir Mehta", payee_vpa: "kabir@paynova",
  payer_bank: "AURB", payee_bank: "MERB", failure_code: null, failure_reason: null, risk_score: 0, latency_ms: 200,
  created_at: new Date().toISOString(), completed_at: null, ...over,
});

const sms = (over: Partial<SmsMessage>): SmsMessage => ({
  id: Math.random().toString(36).slice(2), sender: "AURB-ALERT", body: "Aurora Bank: A/c XX0424 debited Rs 249.00", kind: "debit",
  status: "delivered", created_at: new Date().toISOString(), ...over,
});

describe("payment animations", () => {
  it("success result draws the check, bursts confetti and shows the final amount", () => {
    render(<PaymentResult txn={txn({})} />);
    expect(screen.getByTestId("outcome-success")).toBeInTheDocument();
    expect(screen.getByTestId("confetti")).toBeInTheDocument();
    // The count-up always exposes the final amount to assistive tech.
    expect(screen.getByText(rupees(24900), { selector: ".sr-only" })).toBeInTheDocument();
    expect(screen.getByTestId("payment-result")).toHaveAttribute("data-status", "SUCCESS");
  });

  it("failure shows the red cross and the error reason", () => {
    render(<PaymentResult txn={txn({ status: "FAILED", failure_code: "U30", failure_reason: "Payer account does not have enough balance" })} />);
    expect(screen.getByTestId("outcome-failure")).toBeInTheDocument();
    expect(screen.queryByTestId("confetti")).not.toBeInTheDocument();
    expect(screen.getByText("Payment failed")).toBeInTheDocument();
    expect(screen.getByText(/enough balance/)).toBeInTheDocument();
  });

  it("declined payments explain no money moved and offer a retry", () => {
    const onRetry = vi.fn();
    render(<PaymentDeclined code="Z8" message="Per-transaction limit exceeded" amountPaise={5000} payeeName="Kabir" onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Z8: Per-transaction limit exceeded");
    expect(screen.getByText(/no money was debited/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("derives network hops from the status timeline", () => {
    expect(hopsFromEvents("SUCCESS", [{ status: "INITIATED" }, { status: "DEBITED" }, { status: "CREDITED" }])).toBe(3);
    expect(hopsFromEvents("REVERSED", [{ status: "INITIATED" }, { status: "DEBITED" }])).toBe(2);
    expect(hopsFromEvents("FAILED", [{ status: "INITIATED" }])).toBe(1);
    expect(hopsFromEvents("FAILED", [])).toBe(0);
  });

  it("money flow exposes progress and state", () => {
    render(<MoneyFlow reached={2} state="reversed" />);
    const bar = screen.getByRole("progressbar", { name: "Payment progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "2");
    expect(bar).toHaveAttribute("data-state", "reversed");
    expect(screen.getByText(/returned to your bank/)).toBeInTheDocument();
  });

  it("processing walks the hops the transaction reached, then finishes", async () => {
    vi.useFakeTimers();
    const onFinished = vi.fn();
    const { rerender } = render(<PaymentProcessing txn={null} amountPaise={24900} payeeName="Kabir" onFinished={onFinished} />);
    expect(screen.getByTestId("payment-processing")).toHaveAttribute("aria-busy", "true");
    rerender(<PaymentProcessing txn={txn({ events: [{ status: "INITIATED", detail: "", at: "" }, { status: "DEBITED", detail: "", at: "" }, { status: "CREDITED", detail: "", at: "" }] })} amountPaise={24900} payeeName="Kabir" onFinished={onFinished} />);
    for (let i = 0; i < 10; i++) await act(async () => { vi.advanceTimersByTime(500); });
    expect(onFinished).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("count-up and outcome marks render", () => {
    render(<><CountUp value={12345} format={rupees} /><OutcomeMark outcome="reversed" /></>);
    expect(screen.getByText(rupees(12345), { selector: ".sr-only" })).toBeInTheDocument();
    expect(screen.getByTestId("outcome-reversed")).toBeInTheDocument();
  });
});

describe("SMS demo phone", () => {
  it("groups messages into sender threads, newest thread first", () => {
    const old = sms({ sender: "PAYNVA", kind: "otp", body: "123456 is your PayNova sign-in code.", created_at: "2026-11-27T08:00:00Z" });
    const a1 = sms({ created_at: "2026-11-27T09:00:00Z" });
    const a2 = sms({ created_at: "2026-11-27T10:00:00Z", body: "credited" });
    const threads = groupThreads([a2, a1, old]);
    expect(threads.map((t) => t.sender)).toEqual(["AURB-ALERT", "PAYNVA"]);
    expect(threads[0]!.messages.map((m) => m.id)).toEqual([a1.id, a2.id]);
    expect(threads[0]!.name).toBe("Aurora Bank");
    expect(senderName("UNKNOWN")).toBe("UNKNOWN");
    expect(extractOtp("Use 123456 to sign in")).toBe("123456");
  });

  it("phone inbox lists threads and opens one with the OTP highlighted", async () => {
    render(<PhoneInbox mobile="9876500001" items={[sms({ sender: "PAYNVA", kind: "otp", body: "123456 is your PayNova sign-in code." }), sms({})]} />);
    expect(screen.getByText("+91 9876500001", { exact: false })).toBeInTheDocument();
    const threads = screen.getAllByTestId("sms-thread");
    expect(threads).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /^PAYNVA/ }));
    expect(await screen.findByRole("list", { name: "Messages from PAYNVA" })).toBeInTheDocument();
    expect(screen.getByText("123456", { selector: "mark" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy code 123456" })).toBeInTheDocument();
  });

  it("phone inbox shows an empty state", () => {
    render(<PhoneInbox items={[]} />);
    expect(screen.getByText(/No messages yet/)).toBeInTheDocument();
  });

  it("SMS toast looks like a phone notification and can be dismissed", () => {
    const onClose = vi.fn();
    render(<SmsToast message={sms({ body: "Aurora Bank: A/c XX0424 credited Rs 75.00" })} onClose={onClose} />);
    const toast = screen.getByTestId("sms-toast");
    expect(toast).toHaveAttribute("role", "status");
    expect(toast).toHaveTextContent("AURB-ALERT");
    expect(toast).toHaveTextContent("credited Rs 75.00");
    expect(screen.getByRole("link")).toHaveAttribute("href", "/app/sms");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss SMS notification" }));
    expect(onClose).toHaveBeenCalled();
  });
});
