import { formatCardNumber, formatExpiry, safeCallback, successRedirect } from "@/components/checkout/logic";

describe("checkout logic", () => {
  it("only accepts same-origin relative callbacks", () => {
    expect(safeCallback("/store/success")).toBe("/store/success");
    expect(safeCallback("https://evil.example/x")).toBeNull();
    expect(safeCallback("//evil.example")).toBeNull();
    expect(safeCallback("/\\evil.example")).toBeNull();
    expect(safeCallback(null)).toBeNull();
  });

  it("builds the success redirect with order, payment and signature", () => {
    const url = successRedirect({ id: "order_1", purpose: "merchant" }, { id: "pay_1", signature: "abc" }, "/store/success");
    expect(url).toBe("/store/success?order_id=order_1&payment_id=pay_1&signature=abc");
    expect(successRedirect({ id: "order_1", purpose: "merchant" }, { id: "pay_1", signature: "abc" }, "/s?x=1")).toBe(
      "/s?x=1&order_id=order_1&payment_id=pay_1&signature=abc",
    );
  });

  it("sends top-ups back to the wallet and stays put otherwise", () => {
    expect(successRedirect({ id: "o", purpose: "topup" }, { id: "p", signature: "s" }, null)).toBe(
      "/app/wallet?order_id=o&payment_id=p&signature=s",
    );
    expect(successRedirect({ id: "o", purpose: "merchant" }, { id: "p", signature: "s" }, "https://evil.example")).toBeNull();
  });

  it("formats card inputs", () => {
    expect(formatCardNumber("4111111111111111")).toBe("4111 1111 1111 1111");
    expect(formatCardNumber("41a1")).toBe("411");
    expect(formatExpiry("1230")).toBe("12/30");
    expect(formatExpiry("1")).toBe("1");
  });
});
