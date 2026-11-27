import { expect, test } from "@playwright/test";
import { appLogin, typePin } from "./helpers";

test("a payment sends a bank debit SMS that lands on the demo phone", async ({ page, browser }) => {
  await appLogin(page, "9876500001");
  await expect(page).toHaveURL(/\/app$/);
  const paise = 100 + Math.floor(Math.random() * 800); // Rs 1.00 - 8.99, unique-ish per run
  const amount = (paise / 100).toFixed(2);

  await page.goto("/app/pay");
  await page.getByLabel("UPI ID").fill("kabir@paynova");
  await page.getByRole("button", { name: "Verify payee" }).click();
  await expect(page.getByTestId("verified-payee")).toContainText("Kabir");
  await page.getByLabel("Amount (₹)").fill(amount);
  await page.getByRole("button", { name: "Proceed to pay" }).click();
  await typePin(page, "1234");
  await expect(page.getByTestId("payment-processing")).toBeVisible();
  await expect(page.getByTestId("payment-result")).toContainText("Payment successful");

  // The bank alert slides in as a phone-style notification...
  const debit = new RegExp(`debited Rs ${amount.replace(".", "\\.")}`, "i");
  await expect(page.getByTestId("sms-toast").filter({ hasText: debit })).toBeVisible({ timeout: 20_000 });

  // ...and is in the demo phone inbox, threaded under the bank's sender header.
  await page.goto("/app/sms");
  await page.getByTestId("sms-thread").filter({ hasText: debit }).first().click();
  await expect(page.getByTestId("sms-message").filter({ hasText: debit }).first()).toBeVisible();

  // An anonymous visitor to the demo phone sees only OTPs for a number, never its bank alerts.
  const anon = await browser.newContext();
  const phone = await anon.newPage();
  await phone.goto("/phone?mobile=9876500001");
  await expect(phone.getByTestId("demo-phone")).toBeVisible();
  await expect(phone.getByText("Demo OTPs only.")).toBeVisible();
  await expect(phone.getByText("PAYNVA").first()).toBeVisible();
  await expect(phone.getByText(debit)).toHaveCount(0);
  await anon.close();
});
