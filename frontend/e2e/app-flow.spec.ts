import { expect, test } from "@playwright/test";
import { appLogin, openCustomer, typePin } from "./helpers";

test("onboard, link bank, set PIN, pay a UPI ID; recipient and bank statement show the UTR", async ({ page, browser, request }) => {
  const cust = await openCustomer(request, "Ishaan Kapoor", "5000");
  const handle = `ishaan${Date.now().toString().slice(-6)}`;

  // Onboarding with mobile + OTP, then a custom UPI ID.
  await appLogin(page, cust.mobile);
  await expect(page).toHaveURL(/\/app\/onboarding/);
  await page.getByLabel("Full name").fill("Ishaan Kapoor");
  await page.getByLabel("Custom UPI ID").fill(handle);
  await expect(page.getByText("Available")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  // Account discovery by mobile number, link, set UPI PIN with card + OTP.
  await expect(page).toHaveURL(/\/app\/link/);
  await page.getByRole("button", { name: "Aurora Bank" }).click();
  await page.getByRole("button", { name: /^Link XXXX/ }).click();
  await page.getByLabel("Card last 6 digits").fill(cust.debit_card.last6);
  await page.getByLabel("Expiry (MM/YY)").fill(cust.debit_card.expiry.replace("/", ""));
  await page.getByRole("button", { name: "Send OTP" }).click();
  await page.getByLabel("OTP", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Continue" }).click();
  await typePin(page, "2468");
  await typePin(page, "2468");
  await expect(page.getByText("You are ready to pay")).toBeVisible();

  // Pay riya@paynova: verify the payee name, amount, PIN, success with UTR.
  await page.goto("/app/pay");
  await page.getByLabel("UPI ID").fill("riya@paynova");
  await page.getByRole("button", { name: "Verify payee" }).click();
  await expect(page.getByTestId("verified-payee")).toContainText("Riya Sharma");
  await page.getByLabel("Amount (₹)").fill("123.45");
  await page.getByLabel("Note (optional)").fill("Concert tickets");
  await page.getByRole("button", { name: "Proceed to pay" }).click();
  await typePin(page, "2468");
  const result = page.getByTestId("payment-result");
  await expect(result).toContainText("Payment successful");
  const utr = (await page.getByTestId("utr").innerText()).trim();
  expect(utr).toMatch(/^\d{12}$/);

  // Recipient sees the credit in her app.
  const riyaCtx = await browser.newContext();
  const riya = await riyaCtx.newPage();
  await appLogin(riya, "9876500001");
  await expect(riya).toHaveURL(/\/app$/);
  await riya.goto("/app/history");
  await riya.getByLabel("Search transactions").fill(utr);
  await expect(riya.getByTestId("txn-row").first()).toContainText("Ishaan Kapoor");
  await expect(riya.getByTestId("txn-row").first()).toContainText("+₹123.45");
  await riyaCtx.close();

  // Riya's Aurora Bank statement shows the UPI credit with the same UTR.
  const bankCtx = await browser.newContext();
  const bank = await bankCtx.newPage();
  await bank.goto("/bank/AURB");
  await bank.getByLabel("Customer ID").fill("AURB100001");
  await bank.getByLabel("Password").fill("Demo@1234");
  await bank.getByRole("button", { name: "Continue" }).click();
  await bank.getByLabel("OTP").fill("123456");
  await bank.getByRole("button", { name: "Verify & sign in" }).click();
  await bank.getByRole("link", { name: "Statement", exact: true }).first().click();
  await expect(bank.getByText(utr).first()).toBeVisible();
  await bankCtx.close();
});

test("collect request: request money, payer approves with UPI PIN", async ({ browser }) => {
  const arjunCtx = await browser.newContext();
  const arjun = await arjunCtx.newPage();
  await appLogin(arjun, "9876500002");
  await expect(arjun).toHaveURL(/\/app$/);
  await arjun.goto("/app/request");
  const note = `Cab share ${Date.now().toString().slice(-5)}`;
  await arjun.getByLabel("Request from (UPI ID)").fill("riya@paynova");
  await arjun.getByLabel("Amount (₹)").fill("75");
  await arjun.getByLabel("Note").fill(note);
  await arjun.getByRole("button", { name: "Send request" }).click();
  await expect(arjun).toHaveURL(/\/app\/requests/);

  const riyaCtx = await browser.newContext();
  const riya = await riyaCtx.newPage();
  await appLogin(riya, "9876500001");
  await expect(riya).toHaveURL(/\/app$/);
  await riya.goto("/app/requests");
  const card = riya.getByTestId("collect-card").filter({ hasText: note });
  await card.getByRole("button", { name: /^Pay ₹75/ }).click();
  await typePin(riya, "1234");
  await expect(riya.getByTestId("payment-result")).toContainText("Payment successful");

  await arjun.getByRole("tab", { name: "Sent by me" }).click();
  await arjun.reload();
  await arjun.getByRole("tab", { name: "Sent by me" }).click();
  await expect(arjun.getByTestId("collect-card").filter({ hasText: note })).toContainText(/approved/i);
  await arjunCtx.close();
  await riyaCtx.close();
});
