import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const API = process.env.E2E_API_URL ?? "http://localhost:21101";

export function randomMobile(): string {
  return "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0");
}

export async function staffToken(request: APIRequestContext, email = "staff.aurora@paynova.demo", password = "Staff@1234") {
  const r = await request.post(`${API}/api/staff/auth/login`, { data: { email, password } });
  expect(r.ok()).toBeTruthy();
  return (await r.json()).access_token as string;
}

/** Bank staff opens a fresh customer + account + debit card (used for onboarding tests). */
export async function openCustomer(request: APIRequestContext, name: string, deposit = "5000") {
  const token = await staffToken(request);
  const mobile = randomMobile();
  const r = await request.post(`${API}/api/staff/customers`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { full_name: name, mobile, initial_deposit: deposit },
  });
  expect(r.status()).toBe(201);
  const body = await r.json();
  return { mobile, ...body } as {
    mobile: string;
    customer: { customer_id: string };
    temporary_password: string;
    account: { id: string; account_number: string; ifsc: string };
    debit_card: { last6: string; expiry: string };
  };
}

export async function appLogin(page: Page, mobile: string) {
  await page.goto("/app/login");
  await page.getByLabel("Mobile number").fill(mobile);
  await page.getByRole("button", { name: "Get OTP" }).click();
  await page.getByLabel("One-time password").fill("123456");
  await page.getByRole("button", { name: "Verify and continue" }).click();
}

export async function typePin(page: Page, pin = "1234") {
  const pad = page.getByTestId("pin-pad");
  await expect(pad).toBeVisible();
  await pad.focus();
  await page.keyboard.type(pin);
  await page.keyboard.press("Enter");
}
