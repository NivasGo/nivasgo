import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL } from "../stack";
import { loginWithOtp, useEnglish } from "../tests/helpers";
import {
  acceptedBooking,
  api,
  ownerNotReceivedReady,
  ownerReceived,
  useRateLimitReset,
  type Setup,
} from "../tests/upi-helpers";

// Cancel a paid booking (the tenant picks the reason; a confirm step says the amount and what happens to it) and the
// booking card while a Pay by UPI payment is "not received" (only the card's Pay again), on the running local stack
// (`pnpm local:up`): web at 360 and 390 in English and Telugu, plus the owner's view of the reason. Real captures.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts tenant-cancel.shots.ts

const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-12-tenant-cancel/", import.meta.url),
);
const COMBOS = [
  { width: 360, lang: "en" },
  { width: 360, lang: "te" },
  { width: 390, lang: "en" },
  { width: 390, lang: "te" },
] as const;
type Lang = "en" | "te";

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", "nivasgo-local-postgres-1", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", query],
    { encoding: "utf8" },
  ).trim();
}

useRateLimitReset(() => sql("DELETE FROM rate_limit_events"));

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

/** "Not now" on the set-a-password bar (it has nothing to do with cancelling). */
async function dismissBar(page: Page, lang: string): Promise<void> {
  const notNow = page.getByRole("button", { name: t(lang as Lang, "prompt.password.notNow") });
  if (await notNow.isVisible().catch(() => false)) await notNow.click();
}

/** The whole page (window as tall as the page), or just the screen when a dialog is open. */
async function capture(page: Page, name: string, lang: string, whole = true): Promise<void> {
  await settle(page);
  mkdirSync(outDir, { recursive: true });
  if (whole) await dismissBar(page, lang);
  const size = page.viewportSize()!;
  if (whole) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: size.width, height: Math.max(size.height, height) });
    await page.evaluate(() => window.scrollTo(0, 0));
    await settle(page);
  }
  await page.screenshot({ path: `${outDir}${name}-${size.width}-${lang}.png`, type: "png" });
  if (whole) await page.setViewportSize(size);
}

async function personPage(browser: Browser, phone: string, width: number, lang: Lang) {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await useEnglish(context); // log in in English; the language is switched afterwards
  const page = await context.newPage();
  sql("DELETE FROM rate_limit_events");
  await loginWithOtp(page, WEB_URL, phone);
  await expect(page).not.toHaveURL(/\/login/);
  await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
  return { page, context };
}

async function upiOrder(s: Setup): Promise<{ id: string; ref: string }> {
  const o = await api<{ id: string; ref: string }>(
    "POST",
    `/v1/bookings/${s.bookingId}/pay-by-upi`,
    s.tenant,
  );
  await api("POST", "/v1/upi-payments/i-have-paid", s.tenant, { payment_id: o.id });
  return o;
}

for (const { width, lang } of COMBOS) {
  const tag = `${width} ${lang}`;

  test(`not received, then cancel a booking paid by UPI (${tag})`, async ({ browser }) => {
    const s = await acceptedBooking("Priya");
    const { page, context } = await personPage(browser, s.phone, width, lang);
    const detail = () => page.getByRole("region", { name: s.property }).first();
    try {
      const first = await upiOrder(s);
      await ownerNotReceivedReady(s, first.id, "not_in_account");
      await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
      await expect(detail().getByTestId("upi-state")).toHaveAttribute("data-state", "not_received");
      await expect(detail().getByTestId("pay-booking")).toHaveCount(0);
      await capture(page, "1-not-received-only-pay-again", lang);

      const second = await upiOrder(s);
      await ownerReceived(s, second.id);
      await page.reload({ waitUntil: "networkidle" });
      await detail()
        .getByRole("button", { name: t(lang, "request.cancelBooking") })
        .click();
      const dialog = page.getByTestId("cancel-dialog");
      await expect(dialog).toBeVisible();
      await capture(page, "2-reason-nothing-chosen", lang, false);
      await dialog.getByLabel(t(lang, "cancel.other")).check();
      await dialog.getByLabel(t(lang, "cancel.otherLabel")).fill("Moving to Pune for work");
      await capture(page, "3-reason-own-words", lang, false);
      await dialog.getByLabel(t(lang, "cancel.plans_changed")).check();
      await dialog.getByRole("button", { name: t(lang, "cancel.continue") }).click();
      await expect(dialog.getByTestId("cancel-money")).toBeVisible();
      await capture(page, "4-confirm-paid-by-upi", lang, false);
      await dialog.getByRole("button", { name: t(lang, "request.cancelBooking") }).click();
      await expect(dialog).toBeHidden();
      await capture(page, "5-cancelled", lang);
    } finally {
      await context.close();
    }
  });

  test(`cancel a booking paid online (${tag})`, async ({ browser }) => {
    const s = await acceptedBooking("Kavya");
    const co = await api<{ reference: string }>(
      "POST",
      `/v1/bookings/${s.bookingId}/pay`,
      s.tenant,
    );
    await api("POST", `/v1/payments/simulated/${co.reference}/complete`, undefined, {
      outcome: "success",
    });
    const { page, context } = await personPage(browser, s.phone, width, lang);
    const detail = () => page.getByRole("region", { name: s.property }).first();
    try {
      await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
      await dismissBar(page, lang);
      await detail()
        .getByRole("button", { name: t(lang, "request.cancelBooking") })
        .click();
      const dialog = page.getByTestId("cancel-dialog");
      await dialog.getByLabel(t(lang, "cancel.too_far")).check();
      await dialog.getByRole("button", { name: t(lang, "cancel.continue") }).click();
      await expect(dialog.getByTestId("cancel-money")).toBeVisible();
      await capture(page, "6-confirm-paid-online", lang, false);
      await dialog.getByRole("button", { name: t(lang, "request.cancelBooking") }).click();
      await expect(dialog).toBeHidden();
      await capture(page, "7-cancelled-refunding", lang);
    } finally {
      await context.close();
    }
  });
}

test("the owner reads the tenant's reason in their own language (390 en, te)", async ({
  browser,
}) => {
  for (const lang of ["en", "te"] as const) {
    const { page, context } = await personPage(browser, SEED_OWNER_PHONE, 390, lang);
    try {
      await page.goto(`${WEB_URL}/owner/requests?state=all`, { waitUntil: "networkidle" });
      const card = page.locator("article", { hasText: t(lang, "cancel.too_far") }).first();
      await expect(card).toBeVisible();
      await dismissBar(page, lang);
      await settle(page);
      mkdirSync(outDir, { recursive: true });
      await card.screenshot({ path: `${outDir}8-owner-sees-reason-390-${lang}.png`, type: "png" });
    } finally {
      await context.close();
    }
  }
});
