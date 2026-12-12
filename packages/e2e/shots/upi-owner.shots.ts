import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { test, type Browser, type Page } from "@playwright/test";
import { generate } from "otplib";
import {
  ADMIN_URL,
  WEB_URL,
  clearRateLimits,
  compose,
  otpFromMailpit,
  randomPhone,
} from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Owner Pay by UPI screens and the admin UPI ID check (UPI PR 5), on the standard local stack (`pnpm dev`).
// Seeds fictional payments (upi-owner-seed.sql), then walks Today, Payments to confirm, Record rent, Payment settings
// (property override, Add UPI ID through Confirm it's you) and the admin check, at 360 and 390 (+1366) in English and
// Telugu. Files go to docs/qa/2026-12-12-upi-owner/.
//   $env:E2E_WEB_URL="http://localhost:3100"; $env:E2E_ADMIN_URL="http://127.0.0.1:3101"; $env:E2E_API_URL="http://localhost:8000"
//   $env:E2E_MAILPIT_URL="http://localhost:8125"; pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts upi-owner.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-12-upi-owner/", import.meta.url));
const OWNER = "+919000010001";
const PROPERTY = "Ashoka Men's PG";
const S360 = { width: 360, height: 800 };
const S390 = { width: 390, height: 844 };
const S1366 = { width: 1366, height: 768 };
type Lang = "en" | "te";

test.describe.configure({ mode: "serial" });
test.setTimeout(900_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

// The local stack's database (`pnpm local:up`), the one the pages here are served from; not the e2e stack's.
const DB_CONTAINER = process.env.SHOTS_DB_CONTAINER ?? "nivasgo-local-postgres-1";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      DB_CONTAINER,
      "psql",
      "-U",
      "postgres",
      "-d",
      "nivasgo",
      "-v",
      "ON_ERROR_STOP=1",
      "-qtA",
    ],
    { input: sql, encoding: "utf8" },
  ).trim();
}
const refOf = (n: number) =>
  psql(`SELECT ref FROM payment_orders WHERE tenant_upi_ref = '41234567890${n}'`);

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
}
async function shot(page: Page, name: string, lang: Lang, full = true): Promise<void> {
  await settle(page);
  mkdirSync(outDir, { recursive: true });
  const w = page.viewportSize()?.width ?? 0;
  await page.screenshot({ path: `${outDir}${name}-${w}-${lang}.png`, fullPage: full });
  console.log(`${name}-${w}-${lang}: ${page.url()}`);
}
async function language(page: Page, lang: Lang): Promise<void> {
  await page.context().addCookies([
    { name: "nivasgo-locale", value: lang, url: WEB_URL },
    { name: "nivasgo-admin-locale", value: lang, url: ADMIN_URL },
  ]);
}
async function chooseProperty(page: Page): Promise<void> {
  await page.goto(`${WEB_URL}/owner`);
  const switcher = page.getByLabel(en("oc.switchProperty"));
  const value = await switcher.locator("option", { hasText: PROPERTY }).getAttribute("value");
  if (value && (await switcher.inputValue()) !== value) {
    await switcher.selectOption(value);
    await page.waitForLoadState("networkidle");
  }
}
async function person(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: S390 });
  await useEnglish(context);
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error")
      console.log(`console error on ${page.url()}: ${m.text().slice(0, 200)}`);
  });
  return page;
}
/** Every size and both languages of one page. */
async function everywhere(page: Page, url: string, name: string, sizes = [S360, S390, S1366]) {
  for (const lang of ["en", "te"] as const) {
    await language(page, lang);
    for (const size of sizes) {
      await page.setViewportSize(size);
      await page.goto(`${WEB_URL}${url}`);
      await shot(page, name, lang);
    }
  }
  await language(page, "en");
}

let owner: Page;
async function ownerPage(browser: Browser): Promise<Page> {
  if (owner) return owner;
  clearRateLimits();
  owner = await person(browser);
  await loginWithOtp(owner, WEB_URL, OWNER);
  await owner.waitForURL(/\/owner/);
  await chooseProperty(owner);
  return owner;
}

test("seed, then Today and Payments to confirm", async ({ browser }) => {
  psql(readFileSync(fileURLToPath(new URL("./upi-owner-seed.sql", import.meta.url)), "utf8"));
  await ownerPage(browser);

  // Today with five payments waiting (360 and 390, both languages; 1366 English).
  await everywhere(owner, "/owner", "today-upi", [S360, S390, S1366]);

  // Not received from Today: tap, the reason sheet (first reason chosen), Send = 2 taps.
  await owner.setViewportSize(S390);
  await owner.goto(`${WEB_URL}/owner`);
  const third = refOf(3);
  const row = owner.getByRole("listitem").filter({ hasText: third });
  await row.getByRole("button", { name: en("uo.notReceived") }).click();
  await row.scrollIntoViewIfNeeded();
  await shot(owner, "today-not-received-sheet", "en", false);
  await owner.getByRole("button", { name: /^Send to / }).click();
  await settle(owner);
  await shot(owner, "today-after-not-received", "en", false);
  // Telugu sheet.
  await language(owner, "te");
  await owner.goto(`${WEB_URL}/owner`);
  const second = owner.getByRole("listitem").filter({ hasText: refOf(2) });
  await second.getByRole("button", { name: t("te", "uo.notReceived") }).click();
  await second.scrollIntoViewIfNeeded();
  await shot(owner, "today-not-received-sheet", "te", false);
  await language(owner, "en");

  // Received (one tap): the first rent payment, the late booking amount and the one still on hold.
  await owner.goto(`${WEB_URL}/owner`);
  for (const n of [1, 5]) {
    await owner
      .getByRole("listitem")
      .filter({ hasText: refOf(n) })
      .getByRole("button", { name: en("uo.received"), exact: true })
      .click();
    await settle(owner);
  }
  await shot(owner, "today-after-received", "en", false);
});

test("Payments to confirm, late payment, received list and a refund", async ({ browser }) => {
  await ownerPage(browser);
  await everywhere(owner, "/owner/payments/upi", "payments-to-confirm");
  // Record rent shows the same list on top.
  for (const lang of ["en", "te"] as const) {
    await language(owner, lang);
    await owner.setViewportSize(S390);
    await owner.goto(`${WEB_URL}/owner/payments`);
    await shot(owner, "record-rent-with-upi", lang);
  }
  await language(owner, "en");
  // Record a refund on the received rent payment (390 English: the form and after).
  await owner.setViewportSize(S390);
  await owner.goto(`${WEB_URL}/owner/payments/upi`);
  const received = owner
    .getByRole("region", { name: en("uo.recv.title") })
    .getByRole("listitem")
    .filter({ hasText: refOf(1) });
  await received.getByRole("button", { name: en("uo.refund.button") }).click();
  await received.getByLabel(/^Reason/).fill("Paid twice by mistake");
  await received.scrollIntoViewIfNeeded();
  await shot(owner, "refund-form", "en", false);
  await received.getByRole("button", { name: en("uo.refund.save") }).click();
  await settle(owner);
  await owner.goto(`${WEB_URL}/owner/payments/upi`);
  await shot(owner, "after-refund", "en");
});

test("Payment settings, property override through Confirm it's you", async ({ browser }) => {
  await ownerPage(browser);
  await everywhere(owner, "/owner/payments/settings", "payment-settings");
  if (process.env.SETTINGS_ONLY) return;
  // The login proved the person a moment ago: make it stale so Add UPI ID asks to confirm it's you.
  psql(`UPDATE auth_sessions SET reauth_at = now() - interval '1 hour'
        WHERE user_id = (SELECT id FROM users WHERE phone = '${OWNER}')`);
  await owner.setViewportSize(S390);
  await owner.goto(`${WEB_URL}/owner/payments/settings`);
  await owner.getByRole("button", { name: en("uo.ps.addOverride") }).click();
  await owner
    .getByRole("region", { name: en("uo.add.title") })
    .locator("select")
    .selectOption({ label: "Lakshmi Residency" });
  await owner.getByLabel(en("uo.add.id"), { exact: true }).fill("lakshmi.demo@nivasgo");
  await owner.getByLabel(en("uo.add.name")).fill("Lakshmi Residency");
  await shot(owner, "add-upi-form", "en");
  const since = new Date();
  await owner.getByRole("button", { name: en("uo.add.continue") }).click();
  const dialog = owner.getByRole("dialog");
  await dialog.waitFor();
  if (await dialog.getByRole("button", { name: en("password.useCode") }).isVisible())
    await dialog.getByRole("button", { name: en("password.useCode") }).click();
  await dialog.getByRole("button", { name: en("login.sendOtp") }).click();
  await shot(owner, "confirm-its-you", "en", false);
  const code = await otpFromMailpit(OWNER, since);
  await dialog.getByLabel(en("login.code")).fill(code);
  await owner.waitForTimeout(500);
  await dialog
    .getByRole("button", { name: en("reauth.confirm") })
    .click({ timeout: 5000 })
    .catch(() => undefined);
  await owner.getByText(en("uo.add.waitTitle")).first().waitFor();
  await shot(owner, "add-upi-waiting", "en");
  await owner.goto(`${WEB_URL}/owner/payments/settings`);
  await shot(owner, "settings-after-override", "en");
});

test("admin: UPI ID check next to documents, booking amounts by UPI", async ({ browser }) => {
  await ownerPage(browser);
  clearRateLimits();
  const admin = await person(browser);
  // A fresh platform admin through the onboarding script (the demo admin stays as it is), enrolled with TOTP.
  const adminPhone = randomPhone();
  compose(
    "api",
    "python",
    "-m",
    "scripts.bootstrap",
    "--admin",
    "--owner",
    "E2E Admin",
    "--phone",
    adminPhone,
    "--language",
    "en",
  );
  await loginWithOtp(admin, ADMIN_URL, adminPhone);
  await admin.waitForURL(/\/mfa\/enroll/);
  await admin.getByRole("button", { name: en("mfa.start") }).click();
  const secret = (await admin.locator("code").first().innerText()).replace(/\s/g, "");
  await admin.getByLabel(en("login.code")).fill(await generate({ secret }));
  await admin.getByRole("button", { name: en("mfa.continue") }).click();
  await admin.waitForURL(/\/dashboard/);
  for (const lang of ["en", "te"] as const) {
    await language(admin, lang);
    for (const size of [S360, S390, S1366]) {
      await admin.setViewportSize(size);
      await admin.goto(`${ADMIN_URL}/verification?state=upi`);
      await shot(admin, "admin-upi-check", lang);
    }
  }
  await language(admin, "en");
  await admin.setViewportSize(S1366);
  await admin.goto(`${ADMIN_URL}/finance?view=accounts`);
  await shot(admin, "admin-booking-upi", "en");
  // Allow booking amounts by UPI early, with a reason: the card shows the new state.
  const card = admin.getByRole("listitem").filter({ hasText: "Sri Sai Hostels" }).first();
  await card
    .getByLabel(t("en", "admin.upi.reason"))
    .first()
    .fill("Known owner, three years on NivasGo");
  await card.getByRole("button", { name: t("en", "admin.upi.allow") }).click();
  await settle(admin);
  await shot(admin, "admin-booking-upi-allowed", "en");
  // Matches (owner's refused-check state is shown next): the override's UPI name matches.
  await admin.goto(`${ADMIN_URL}/verification?state=upi`);
  const check = admin.locator("main ul > li").first();
  await check.getByLabel(t("en", "admin.reasonOwner")).fill("The name is not on the KYC documents");
  await check.getByRole("button", { name: t("en", "admin.upi.noMatch") }).click();
  await settle(admin);
  await shot(admin, "admin-upi-check-after", "en");
  // The owner now sees the refused check with its reason.
  await owner.setViewportSize(S390);
  await owner.goto(`${WEB_URL}/owner/payments/settings`);
  await shot(owner, "settings-check-refused", "en");
});

test("Telugu: Payment settings with the refused checks", async ({ browser }) => {
  await ownerPage(browser);
  await language(owner, "te");
  for (const size of [S360, S390]) {
    await owner.setViewportSize(size);
    await owner.goto(`${WEB_URL}/owner/payments/settings`);
    await shot(owner, "settings-check-refused", "te");
  }
  await language(owner, "en");
});
