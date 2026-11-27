// Regenerate README screenshots against a running, seeded stack.
//   docker compose up -d --build --wait   (or local dev servers)
//   cd frontend && node scripts/screenshots.mjs
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.env.WEB_URL ?? "http://localhost:21100";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "screenshots");
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const settle = async (page) => {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(700);
};
const shot = async (page, name, full = false) => {
  await settle(page);
  // Drop transient toasts (e.g. the demo OTP hint) so they do not cover the UI.
  await page.evaluate(() => document.querySelectorAll("[data-sonner-toaster]").forEach((e) => { e.style.display = "none"; }));
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full });
  console.log(`saved ${name}.png`);
};

async function appLogin(page, mobile) {
  await page.goto(`${BASE}/app/login`);
  await page.getByLabel("Mobile number").fill(mobile);
  await page.getByRole("button", { name: "Get OTP" }).click();
  await page.getByLabel("One-time password").fill("123456");
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await page.waitForURL(/\/app$/);
}
async function typePin(page, pin) {
  await page.getByTestId("pin-pad").focus();
  await page.keyboard.type(pin);
}

// ---------- Landing (desktop)
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
let page = await desk.newPage();
await page.goto(BASE);
await shot(page, "landing");

// ---------- PayNova app (phone)
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
page = await phone.newPage();
await appLogin(page, "9876500001");
await page.getByTestId("my-vpa").waitFor();
await shot(page, "app-home");
await page.goto(`${BASE}/app/pay`);
await page.getByLabel("UPI ID").fill("kabir@paynova");
await page.getByRole("button", { name: "Verify payee" }).click();
await page.getByTestId("verified-payee").waitFor();
await page.getByLabel("Amount (₹)").fill("249");
await page.getByLabel("Note (optional)").fill("Lunch");
await shot(page, "app-pay-verify");
await page.getByRole("button", { name: "Proceed to pay" }).click();
await typePin(page, "12");
await shot(page, "app-pin-pad");
await page.keyboard.type("34");
await page.keyboard.press("Enter");
// Mid-flight: the coin travelling Your bank -> PayNova switch -> payee bank.
await page.getByTestId("payment-processing").waitFor();
await page.waitForTimeout(650);
await page.screenshot({ path: join(OUT, "app-payment-processing.png") });
console.log("saved app-payment-processing.png");
await page.getByTestId("payment-result").waitFor();
await page.waitForTimeout(500);
await page.screenshot({ path: join(OUT, "app-payment-celebrate.png") });
console.log("saved app-payment-celebrate.png");
// The payer's bank texts a debit alert; it slides in like a phone notification.
await page.getByTestId("sms-toast").waitFor({ timeout: 20000 });
await page.waitForTimeout(900);
await page.screenshot({ path: join(OUT, "app-sms-toast.png") });
console.log("saved app-sms-toast.png");
await page.getByRole("button", { name: "Dismiss SMS notification" }).click();
await page.waitForTimeout(1200);
await shot(page, "app-payment-success");
await page.getByRole("link", { name: "View details" }).click();
await page.getByLabel("Status timeline").waitFor();
await shot(page, "app-txn-timeline", true);
await page.goto(`${BASE}/app/sms`);
await page.getByTestId("sms-thread").first().waitFor();
await shot(page, "app-sms-inbox");
await page.getByTestId("sms-thread").first().click();
await page.getByTestId("sms-message").first().waitFor();
await shot(page, "app-sms-thread");
await page.goto(`${BASE}/app/history`);
await page.getByTestId("txn-row").first().waitFor();
await shot(page, "app-history");
await page.goto(`${BASE}/app/requests`);
await page.getByTestId("collect-card").first().waitFor();
await shot(page, "app-requests");
await page.goto(`${BASE}/app/qr`);
await page.getByTestId("qr-image").waitFor();
await shot(page, "app-my-qr");
await page.goto(`${BASE}/app/insights`);
await page.getByRole("button", { name: "Where did my money go this year?" }).click();
await page.getByRole("img").first().waitFor();
await shot(page, "app-insights");
await page.emulateMedia({ colorScheme: "dark" });
await page.goto(`${BASE}/app`);
await page.getByRole("button", { name: "Switch to dark mode" }).click();
await shot(page, "app-home-dark");
await page.getByRole("button", { name: "Switch to light mode" }).click();

// ---------- Demo phone (desktop, anonymous: demo OTPs only)
page = await desk.newPage();
await page.goto(`${BASE}/phone?mobile=9876500001`);
await page.getByTestId("sms-thread").first().waitFor();
await shot(page, "demo-phone");

// ---------- Bank portal (desktop)
page = await desk.newPage();
await page.goto(`${BASE}/bank/AURB`);
await page.getByLabel("Customer ID").fill("AURB100001");
await page.getByLabel("Password").fill("Demo@1234");
await page.getByRole("button", { name: "Continue" }).click();
await page.getByLabel("OTP").fill("123456");
await page.getByRole("button", { name: "Verify & sign in" }).click();
await page.getByTestId("total-balance").waitFor();
await shot(page, "bank-dashboard");
await page.getByRole("link", { name: "Statement", exact: true }).first().click();
await page.getByTestId("statement-row").first().waitFor();
await shot(page, "bank-statement");

// ---------- Demo Store + checkout
await page.goto(`${BASE}/store`);
await shot(page, "store");
await page.getByRole("button", { name: "Buy Aurora Desk Lamp" }).click();
await page.getByTestId("checkout-amount").waitFor();
await page.getByRole("tab", { name: "Card" }).click();
await page.getByLabel("Card number").fill("4111 1111 1111 1111");
await page.getByLabel("Expiry (MM/YY)").fill("12/30");
await page.getByLabel("CVV").fill("123");
await page.getByLabel("Name on card").fill("Riya Sharma");
await page.getByRole("button", { name: "Pay with card" }).click();
await page.getByLabel("One-time password").waitFor();
await shot(page, "checkout-card-otp");
await page.getByLabel("One-time password").fill("123456");
await page.getByRole("button", { name: "Submit OTP" }).click();
await page.getByText("Payment verified").waitFor();
await page.waitForTimeout(1500); // let the amount count-up finish
await shot(page, "store-success");
await page.goto(`${BASE}/store`);
await page.getByRole("button", { name: "Buy Meridian Canvas Tote" }).click();
await page.getByTestId("checkout-amount").waitFor();
await page.getByRole("tab", { name: "UPI QR" }).click();
await page.getByRole("button", { name: "Show QR code" }).click();
await page.getByAltText("UPI QR code for this order").waitFor();
await shot(page, "checkout-upi-qr");

// ---------- Merchant console
const merch = await browser.newContext({ viewport: { width: 1440, height: 900 } });
page = await merch.newPage();
await page.goto(`${BASE}/merchant`);
await page.getByLabel("Mobile number").fill("6000000002");
await page.getByRole("button", { name: "Send OTP" }).click();
await page.getByLabel("OTP").fill("123456");
await page.getByRole("button", { name: "Verify and sign in" }).click();
await page.getByRole("tab", { name: "Overview" }).waitFor();
await shot(page, "merchant-overview");
await page.getByRole("tab", { name: "Payments" }).click();
await shot(page, "merchant-payments");
await page.getByRole("tab", { name: "Webhooks" }).click();
await shot(page, "merchant-webhooks");
await page.goto(`${BASE}/docs/gateway`);
await shot(page, "gateway-docs");

// ---------- Staff console + ops
const staff = await browser.newContext({ viewport: { width: 1440, height: 900 } });
page = await staff.newPage();
await page.goto(`${BASE}/staff`);
await page.getByLabel("Email").fill("staff.aurora@paynova.demo");
await page.getByLabel("Password").fill("Staff@1234");
await page.getByRole("button", { name: "Sign in" }).click();
await page.getByLabel("Search customers").waitFor();
await shot(page, "staff-customers");
await page.goto(`${BASE}/staff/disputes`);
await shot(page, "staff-disputes");
await page.goto(`${BASE}/staff/transactions`);
await shot(page, "staff-transactions");
const ops = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
page = await ops.newPage();
await page.goto(`${BASE}/ops`);
await page.getByLabel("Email").fill("ops@paynova.demo");
await page.getByLabel("Password").fill("Admin@1234");
await page.getByRole("button", { name: "Sign in" }).click();
await page.waitForTimeout(2500);
await shot(page, "ops-dashboard", true);

await browser.close();
