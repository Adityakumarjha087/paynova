import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PaymentResult } from "@/components/app/payment-result";
import { PinPad } from "@/components/pin-pad";
import { initials, paiseToInput, relative, rupees, toPaise } from "@/lib/format";
import type { Txn } from "@/lib/types";
import { buildIntent, parseIntent } from "@/lib/upi";

vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));

describe("money formatting", () => {
  it("parses rupee input into paise strictly", () => {
    expect(toPaise("123.45")).toBe(12345);
    expect(toPaise("1,000")).toBe(100000);
    expect(toPaise("0.5")).toBe(50);
    for (const bad of ["0", "", "1.234", "abc", "-5", "1e3"]) expect(toPaise(bad)).toBeNull();
    expect(paiseToInput(12300)).toBe("123");
    expect(rupees(12345)).toContain("123.45");
    expect(initials("Riya Sharma")).toBe("RS");
    expect(relative(new Date(Date.now() - 120_000).toISOString())).toBe("2 min ago");
  });
});

describe("UPI intent", () => {
  it("builds and parses the standard upi://pay link", () => {
    const uri = buildIntent({ pa: "riya@paynova", pn: "Riya Sharma", amountPaise: 12050, note: "Dinner & drinks", tr: "order_1" });
    expect(uri).toBe("upi://pay?pa=riya@paynova&pn=Riya%20Sharma&am=120.50&cu=INR&tn=Dinner%20%26%20drinks&tr=order_1");
    expect(parseIntent(uri)).toMatchObject({ pa: "riya@paynova", am: "120.50", tn: "Dinner & drinks", tr: "order_1" });
    expect(parseIntent("kabir@paynova")).toMatchObject({ pa: "kabir@paynova" });
    expect(parseIntent("upi://pay?pa=x@y&cu=USD")).toBeNull();
    expect(parseIntent("https://example.com")).toBeNull();
  });
});

describe("PinPad", () => {
  it("accepts keyboard digits, masks them and submits on Enter", async () => {
    const onSubmit = vi.fn();
    render(<PinPad title="Enter UPI PIN" onSubmit={onSubmit} />);
    const pad = screen.getByTestId("pin-pad");
    pad.focus();
    await userEvent.keyboard("12");
    expect(screen.getByLabelText("2 of 4 digits entered")).toBeInTheDocument();
    await userEvent.keyboard("{Backspace}34");
    expect(screen.queryByText("1")).toBeInTheDocument(); // keypad digit, never the PIN itself
    await userEvent.keyboard("5{Enter}");
    expect(onSubmit).toHaveBeenCalledWith("1345");
    expect(screen.getByLabelText("0 of 4 digits entered")).toBeInTheDocument();
  });

  it("supports tapping and 6-digit PINs, and shows errors", () => {
    const onSubmit = vi.fn();
    render(<PinPad title="Set PIN" error="Wrong PIN" onSubmit={onSubmit} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Wrong PIN");
    fireEvent.click(screen.getByRole("radio", { name: "6 digits" }));
    for (const d of ["1", "2", "3", "4", "5", "6"]) fireEvent.click(screen.getByRole("button", { name: `Digit ${d}` }));
    fireEvent.click(screen.getByRole("button", { name: "Submit PIN" }));
    expect(onSubmit).toHaveBeenCalledWith("123456");
  });
});

const txn = (over: Partial<Txn>): Txn => ({
  id: "t1", utr: "123456789012", rrn: "1", type: "PAY", channel: "upi", status: "SUCCESS", amount_paise: 25050, note: "Lunch",
  category: "food", direction: "debit", payer_name: "A", payer_vpa: "a@paynova", payee_name: "Cafe", payee_vpa: "cafe@paynova",
  payer_bank: "AURB", payee_bank: "MERB", failure_code: null, failure_reason: null, risk_score: 0, latency_ms: 200,
  created_at: new Date().toISOString(), completed_at: null, ...over,
});

describe("PaymentResult", () => {
  it("shows success with UTR", () => {
    render(<PaymentResult txn={txn({})} />);
    expect(screen.getByText("Payment successful")).toBeInTheDocument();
    expect(screen.getByTestId("utr")).toHaveTextContent("123456789012");
  });
  it("explains reversals", () => {
    render(<PaymentResult txn={txn({ status: "REVERSED", failure_code: "U12", failure_reason: "Payee bank could not credit" })} />);
    expect(screen.getByText("Payment reversed")).toBeInTheDocument();
    expect(screen.getByText(/returned to your account/)).toBeInTheDocument();
  });
});
