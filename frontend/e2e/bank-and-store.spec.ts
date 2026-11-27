import { expect, test } from "@playwright/test";
import { API, staffToken } from "./helpers";

test("net-banking login with OTP and a NEFT transfer to a new beneficiary", async ({ page, request }) => {
  // A fresh Meridian Bank customer to pay (opened through the staff API).
  const token = await staffToken(request, "staff.meridian@paynova.demo");
  const mobile = "8" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0");
  const r = await request.post(`${API}/api/staff/customers`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { full_name: "Tara Bose", mobile },
  });
  const target = (await r.json()).account as { account_number: string; ifsc: string };

  await page.goto("/bank/AURB");
  await page.getByLabel("Customer ID").fill("AURB100001");
  await page.getByLabel("Password").fill("Demo@1234");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("OTP").fill("123456");
  await page.getByRole("button", { name: "Verify & sign in" }).click();
  await expect(page.getByTestId("total-balance")).toBeVisible();

  await page.getByRole("link", { name: "Fund transfer" }).click();
  await page.getByLabel("Beneficiary name").fill("Tara Bose");
  await page.getByLabel("Account number").fill(target.account_number);
  await page.getByLabel("IFSC").fill(target.ifsc);
  await page.getByRole("button", { name: "Add beneficiary" }).click();
  await expect(page.getByText(/cooling/i).first()).toBeVisible();

  const beneficiary = page.getByLabel("Beneficiary", { exact: true });
  const options = await beneficiary.locator("option").allTextContents();
  await beneficiary.selectOption({ label: options.find((o) => o.includes("Tara Bose"))! });
  await page.getByLabel("Amount (₹)").fill("2500");
  await page.getByLabel("Transfer mode").selectOption("NEFT");
  await page.getByLabel("Remarks").fill("Books");
  await page.getByRole("button", { name: "Transfer now" }).click();
  const result = page.getByTestId("transfer-result");
  await expect(result).toContainText(/UTR \d{12}/);
  await expect(result).toContainText(/success/i);
});

test("Demo Store checkout through PayNova Checkout (UPI sandbox) and merchant-side verification", async ({ page }) => {
  await page.goto("/store");
  await page.getByRole("button", { name: "Buy Kaveri Clay Mug" }).click();
  await expect(page).toHaveURL(/\/checkout\/order_/);
  await expect(page.getByTestId("checkout-merchant")).toContainText("Nova Demo Store");
  await expect(page.getByTestId("checkout-amount")).toContainText("349");
  await page.getByRole("tab", { name: "UPI ID" }).click();
  await page.getByRole("button", { name: "success@paynova" }).click();
  await page.getByRole("button", { name: "Verify and pay" }).click();
  await expect(page).toHaveURL(/\/store\/success/);
  await expect(page.getByText("Payment verified")).toBeVisible();
  await expect(page.getByTestId("store-product")).toContainText("Kaveri Clay Mug");
});

test("Demo Store card payment with OTP step", async ({ page }) => {
  await page.goto("/store");
  await page.getByRole("button", { name: "Buy Nova Dot-Grid Notebook" }).click();
  await page.getByRole("tab", { name: "Card" }).click();
  await page.getByLabel("Card number").fill("4111 1111 1111 1111");
  await page.getByLabel("Expiry (MM/YY)").fill("12/30");
  await page.getByLabel("CVV").fill("123");
  await page.getByLabel("Name on card").fill("Test Buyer");
  await page.getByRole("button", { name: "Pay with card" }).click();
  await page.getByLabel("One-time password").fill("123456");
  await page.getByRole("button", { name: "Submit OTP" }).click();
  await expect(page.getByText("Payment verified")).toBeVisible();
});
