import { test, type Browser, type Page } from "@playwright/test";
import { ADMIN_URL, MAILPIT_URL, WEB_URL, otpFromMailpit, randomPhone } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Visual QA for password login on mobile (2026-12-05): each screen at 390 and 1366 into
// docs/qa/<QA_DIR>/pw-<screen>-<w>x<h>.png, plus proof in the Mailpit dev-inbox that a password login
// sends no SMS. Not a test; someone looks at every screenshot.
//   QA_DIR=2026-12-05-batch pnpm exec playwright test -c playwright.shots.config.ts password.shots.ts

const dir = process.env.QA_DIR ?? new Date().toISOString().slice(0, 10);
const outDir = new URL(`../../../docs/qa/${dir}/`, import.meta.url);
const PASSWORD = "monsoon kite garden 42";
const SIZES = [
  [390, 844],
  [1366, 768],
] as const;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  const file = new URL(`pw-${name}-${width}x${height}.png`, outDir).pathname.replace(
    /^\/([A-Z]:)/,
    "$1",
  );
  await page.screenshot({ path: file, fullPage: true });
  console.log(`shot pw-${name}-${width}x${height}: ${page.url()}`);
}

async function person(browser: Browser, width: number, height: number): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: phone,
    hasTouch: phone,
  });
  await useEnglish(context);
  return context.newPage();
}

async function smsTo(phone: string): Promise<string[]> {
  const r = await fetch(
    `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`subject:"to ${phone}"`)}`,
  );
  const body = (await r.json()) as { messages: { Subject: string }[] };
  return body.messages.map((m) => m.Subject).filter((s) => s.includes("[DEV sms_dlt]"));
}

/** A tenant who signed up with a password (one code). Returns the phone. */
async function tenantWithPassword(browser: Browser): Promise<string> {
  const page = await person(browser, 390, 844);
  const phone = randomPhone();
  await page.goto(`${WEB_URL}/signup`);
  await page.getByRole("button", { name: en("auth.choose.tenant") }).click();
  await page.getByLabel(en("signup.name")).fill("Priya QA");
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("signup.passwordOptional")).fill(PASSWORD);
  await page.getByLabel(en("login.acceptTerms")).check();
  await shot(page, "signup-tenant");
  const since = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  await page.getByLabel(en("login.code")).fill(await otpFromMailpit(phone, since));
  await page.getByRole("button", { name: en("login.verify"), exact: true }).click();
  await page.waitForURL((u) => !u.pathname.endsWith("/signup"));
  await page.context().close();
  return phone;
}

test.describe.configure({ mode: "serial" });

test("log in (mobile + password), wrong password, no SMS; sign-up; forgot by code", async ({
  browser,
}) => {
  const phone = await tenantWithPassword(browser);
  const smsAfterSignup = await smsTo(phone);
  console.log(`SMS after sign-up: ${smsAfterSignup.length} (${smsAfterSignup.join("; ")})`);

  for (const [w, h] of SIZES) {
    const page = await person(browser, w, h);
    await page.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
    await shot(page, "login-mobile");
    await page.getByLabel(en("login.phone")).fill(phone.slice(3));
    await page.getByLabel(en("password"), { exact: true }).fill("not my password");
    await page
      .locator("main form")
      .getByRole("button", { name: en("login"), exact: true })
      .click();
    await page.getByText(en("login.mobilePasswordIncorrect")).waitFor();
    await shot(page, "login-wrong-password");
    await page.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
    await page
      .locator("main form")
      .getByRole("button", { name: en("login"), exact: true })
      .click();
    await page.waitForURL((u) => !u.pathname.endsWith("/login"));
    await shot(page, "after-password-login");
    await page.context().close();

    const code = await person(browser, w, h);
    await code.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
    await code.getByRole("button", { name: en("login.useCode") }).click();
    await shot(code, "login-use-code");
    await code.goto(`${WEB_URL}/signup`, { waitUntil: "networkidle" });
    await code.getByRole("button", { name: en("auth.choose.owner") }).click();
    await shot(code, "signup-owner");
    await code.context().close();
  }
  await new Promise((r) => setTimeout(r, 3000)); // anything queued reaches Mailpit within this
  const smsAfterLogins = await smsTo(phone);
  console.log(
    `SMS after 2 password logins (+2 wrong): ${smsAfterLogins.length} (unchanged: ${smsAfterLogins.length === smsAfterSignup.length})`,
  );

  // Forgot password on the Mobile tab: a reset code, a new password, logged in.
  for (const [w, h] of SIZES) {
    const page = await person(browser, w, h);
    await page.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
    await page.getByRole("link", { name: en("password.forgot") }).click();
    await page.waitForURL(/forgot-password/);
    await page.waitForLoadState("networkidle");
    await shot(page, "forgot-mobile");
    await page.getByLabel(en("login.phone")).fill(phone.slice(3));
    const since = new Date();
    await page.getByRole("button", { name: en("login.sendOtp") }).click();
    await page.getByLabel(en("login.code")).fill(await otpFromMailpit(phone, since));
    await page.getByLabel(en("password.new")).fill(PASSWORD);
    await shot(page, "forgot-mobile-code");
    await page.getByRole("button", { name: en("password.reset") }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/forgot-password"));
    await shot(page, "forgot-mobile-done");
    await page.context().close();
  }
});

test("set-a-password prompt after a code login (tenant and owner)", async ({ browser }) => {
  // A tenant with no password, logging in with a code.
  const phone = randomPhone();
  const first = await person(browser, 390, 844);
  await loginWithOtp(first, WEB_URL, phone, { name: "Ravi QA" });
  await first.waitForURL((u) => !u.pathname.endsWith("/login"));
  await first.context().close();
  for (const [w, h] of SIZES) {
    const page = await person(browser, w, h);
    await loginWithOtp(page, WEB_URL, phone);
    await page.waitForURL((u) => !u.pathname.endsWith("/login"));
    await page.getByRole("heading", { name: en("prompt.password.title") }).waitFor();
    await shot(page, "prompt-tenant");
    await page.context().close();
  }
  // The seeded owner (no password set) sees it on the console.
  for (const [w, h] of SIZES) {
    const page = await person(browser, w, h);
    await loginWithOtp(page, WEB_URL, "+919000010001");
    await page.waitForURL((u) => !u.pathname.endsWith("/login"));
    await page.goto(`${WEB_URL}/owner`);
    await page.waitForLoadState("networkidle");
    await shot(page, "prompt-owner");
    await page.context().close();
  }
});

test("guest: set a password to track this request", async ({ browser }) => {
  for (const [w, h] of SIZES) {
    const guest = await person(browser, w, h);
    await guest.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
    await guest.locator("main article h2 a").first().click();
    await guest.waitForURL(/\/listing\//);
    await guest
      .getByRole("link", { name: en("scheduleVisit") })
      .first()
      .click();
    await guest.getByRole("button", { name: en("guest.continue") }).click();
    await guest
      .getByRole("group", { name: en("visit.hours") })
      .getByRole("button")
      .first()
      .click();
    const phone = randomPhone();
    await guest.getByLabel(en("signup.name")).fill("Lakshmi QA");
    await guest.getByLabel(en("login.phone")).fill(phone.slice(3));
    await guest.getByLabel(en("auth.emailLabel")).fill(`qa${Date.now()}@example.com`);
    await guest.getByLabel(en("login.acceptTerms")).check();
    const since = new Date();
    await guest.getByRole("button", { name: en("login.sendOtp") }).click();
    await guest.getByLabel(en("login.code")).fill(await otpFromMailpit(phone, since));
    await guest.getByRole("button", { name: /^Schedule visit · / }).click();
    await guest.getByRole("heading", { name: en("guest.setPasswordTitle") }).waitFor();
    await shot(guest, "guest-set-password");
    await guest.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
    await guest.getByRole("button", { name: en("password.set") }).click();
    await guest.getByText(en("guest.passwordSet")).waitFor();
    await shot(guest, "guest-password-set");
    await guest.context().close();
  }
});

test("admin: SMS sent per day", async ({ browser }) => {
  for (const [w, h] of SIZES) {
    const page = await person(browser, w, h);
    await loginWithOtp(page, ADMIN_URL, "+919000019999");
    await page.waitForURL((u) => !u.pathname.endsWith("/login"));
    await page.goto(`${ADMIN_URL}/sms-usage`);
    await page
      .getByRole("heading", { name: en("admin.sms.title") })
      .first()
      .waitFor();
    await shot(page, "admin-sms");
    await page.context().close();
  }
});
