import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { generate } from "otplib";
import { SEED_OWNER_PHONE, WEB_URL } from "../stack";
import { loginWithOtp, useEnglish } from "../tests/helpers";
import {
  acceptedBooking,
  api,
  ownerReceived,
  useRateLimitReset,
  type Setup,
} from "../tests/upi-helpers";

// UPI refunds due (migration 072), on the running local stack (`pnpm local:up`): the owner's Today row and the
// Record a refund sheet (ready reason chosen), Payment settings while a refund is escalated (booking amounts online
// only), the tenant's card (support following it up, then refunded with the reason in their language), and the admin
// Overdue refunds tab with Clear. Web at 360 and 390 in English and Telugu. Real captures; the 7 days are made by
// moving the payment's dates back, then the worker's job runs once.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts refund-due.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-12-refund-due/", import.meta.url));
const ADMIN = process.env.E2E_ADMIN_URL ?? "http://127.0.0.1:3201";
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

/** The worker's hourly job, once (reminders and escalation). */
function followups(): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "nivasgo-local-api-1",
      "python",
      "-c",
      "import psycopg\nfrom psycopg.rows import dict_row\nfrom app.config import settings\n" +
        "from app import upi_payments as u\n" +
        "c = psycopg.connect(settings.database_url, row_factory=dict_row)\n" +
        "print(u.refund_followups(c)); c.commit()",
    ],
    { encoding: "utf8" },
  ).trim();
}

useRateLimitReset(() => sql("DELETE FROM rate_limit_events"));

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function dismissBar(page: Page, lang: Lang): Promise<void> {
  const notNow = page.getByRole("button", { name: t(lang, "prompt.password.notNow") });
  if (await notNow.isVisible().catch(() => false)) await notNow.click();
}

async function shoot(target: Locator, name: string, width: number, lang: Lang): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  await target.scrollIntoViewIfNeeded();
  await target.screenshot({ path: `${outDir}${name}-${width}-${lang}.png`, type: "png" });
}

async function personPage(browser: Browser, phone: string, width: number, lang: Lang) {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await useEnglish(context);
  const page = await context.newPage();
  sql("DELETE FROM rate_limit_events");
  await loginWithOtp(page, WEB_URL, phone);
  await expect(page).not.toHaveURL(/\/login/);
  await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
  return { page, context };
}

/** Paid by UPI, received, then the tenant cancelled 7 days ago: the refund is due and escalated. */
async function overdueRefund(lang: Lang): Promise<{ s: Setup; ref: string }> {
  const s = await acceptedBooking("Anjali");
  const o = await api<{ id: string; ref: string }>(
    "POST",
    `/v1/bookings/${s.bookingId}/pay-by-upi`,
    s.tenant,
  );
  await api("POST", "/v1/upi-payments/i-have-paid", s.tenant, { payment_id: o.id });
  await ownerReceived(s, o.id);
  await api("POST", `/v1/bookings/${s.bookingId}/cancel`, s.tenant, {
    reason_code: "plans_changed",
  });
  sql(`UPDATE users SET language = '${lang}' WHERE id = (SELECT payer_user_id FROM payment_orders
       WHERE id = '${o.id}')`);
  sql(`UPDATE payment_orders SET paid_at = now() - interval '8 days' WHERE id = '${o.id}'`);
  // Local stack only: request_events is append-only, so this one backdate runs with triggers off for the session.
  sql(`SET session_replication_role = replica; UPDATE request_events SET at = now() - interval '7 days 2 hours'
       WHERE booking_id = '${s.bookingId}' AND status = 'cancelled'`);
  console.log(`[refund-due] ${o.ref}: ${followups()}`);
  return { s, ref: o.ref };
}

const clearAll = () =>
  sql(`UPDATE upi_refund_escalations SET cleared_at = now(), clear_reason = 'Shots: start clean',
         cleared_by = (SELECT id FROM users WHERE phone = '+919000019999') WHERE cleared_at IS NULL`);

for (const { width, lang } of COMBOS) {
  test(`refund due: owner Today, sheet, settings; tenant card (${width} ${lang})`, async ({
    browser,
  }) => {
    clearAll();
    const { s, ref } = await overdueRefund(lang);
    const owner = await personPage(browser, SEED_OWNER_PHONE, width, lang);
    try {
      const page = owner.page;
      await page.goto(`${WEB_URL}/owner`, { waitUntil: "networkidle" });
      await dismissBar(page, lang);
      const row = page.getByRole("listitem").filter({ hasText: ref });
      await expect(row).toContainText(t(lang, "uo.due.escalated"));
      await settle(page);
      await shoot(row, "1-today-refund-due", width, lang);
      await row.getByRole("button", { name: t(lang, "uo.refund.button") }).click();
      await expect(
        row.getByRole("button", { name: t(lang, "uo.refund.why.booking_cancelled") }),
      ).toHaveAttribute("aria-pressed", "true");
      await settle(page);
      await shoot(row, "2-record-refund-sheet", width, lang);
      // The second tap, scrolled to as a person would: above the bottom bar.
      const save = row.getByRole("button", { name: t(lang, "uo.refund.save") });
      await save.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await settle(page);
      mkdirSync(outDir, { recursive: true });
      await page.screenshot({ path: `${outDir}2b-record-refund-save-${width}-${lang}.png` });

      await page.goto(`${WEB_URL}/owner/payments/settings`, { waitUntil: "networkidle" });
      const why = page.getByText(t(lang, "uo.reason.upi_refund_overdue")).first();
      await expect(why).toBeVisible();
      await settle(page);
      await shoot(
        page.locator("li, section, article").filter({ has: why }).last(),
        "3-settings-booking-online-only",
        width,
        lang,
      );
    } finally {
      await owner.context.close();
    }

    const tenant = await personPage(browser, s.phone, width, lang);
    try {
      const page = tenant.page;
      await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
      await dismissBar(page, lang);
      const card = page.getByTestId("upi-state").first();
      await expect(card).toContainText(t(lang, "upay.refundEscalated"));
      await settle(page);
      await shoot(card, "4-tenant-support-following", width, lang);

      // The owner records it with the ready reason: the tenant reads it in their language.
      await api("POST", "/v1/upi-payments/record-refund", s.owner, {
        payment_id: sql(`SELECT id FROM payment_orders WHERE ref = '${ref}'`),
        reason_code: "booking_cancelled",
      });
      await page.reload({ waitUntil: "networkidle" });
      await expect(card).toContainText(t(lang, "uo.refund.why.booking_cancelled"));
      await settle(page);
      await shoot(card, "5-tenant-refunded", width, lang);
    } finally {
      await tenant.context.close();
    }
  });
}

test("admin: Overdue refunds, then Clear (360, 390; en, te)", async ({ browser }) => {
  clearAll();
  await overdueRefund("en");
  // A fresh TOTP enrolment for the local admin (local stack only; the secret is never printed).
  for (const table of ["totp_recovery_codes", "user_totp"])
    sql(
      `DELETE FROM ${table} WHERE user_id = (SELECT id FROM users WHERE phone = '+919000019999')`,
    );
  const ctx = await browser.newContext({ viewport: { width: 390, height: 900 } });
  await ctx.addCookies([{ name: "nivasgo-admin-locale", value: "en", url: ADMIN }]);
  const ap = await ctx.newPage();
  try {
    sql("DELETE FROM rate_limit_events");
    await loginWithOtp(ap, ADMIN, "+919000019999");
    await ap.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 30_000 });
    if (ap.url().includes("/mfa/enroll")) {
      await ap.getByRole("button", { name: t("en", "mfa.start") }).click();
      const secret = (await ap.locator("code").first().innerText()).replace(/\s/g, "");
      await ap.getByLabel(t("en", "login.code")).fill(await generate({ secret }));
      await ap.getByRole("button", { name: t("en", "mfa.continue") }).click();
      await ap.waitForURL((u) => !u.pathname.includes("/mfa"), { timeout: 30_000 });
    }
    for (const lang of ["en", "te"] as const) {
      await ctx.addCookies([{ name: "nivasgo-admin-locale", value: lang, url: ADMIN }]);
      for (const w of [360, 390]) {
        await ap.setViewportSize({ width: w, height: 900 });
        await ap.goto(`${ADMIN}/bookings?view=refunds`, { waitUntil: "networkidle" });
        await expect(ap.getByText(t(lang, "admin.bk.refund.notRefunded")).first()).toBeVisible();
        await settle(ap);
        mkdirSync(outDir, { recursive: true });
        await ap.screenshot({ path: `${outDir}6-admin-overdue-${w}-${lang}.png`, fullPage: true });
      }
    }
    await ap.setViewportSize({ width: 390, height: 900 });
    await ctx.addCookies([{ name: "nivasgo-admin-locale", value: "en", url: ADMIN }]);
    await ap.goto(`${ADMIN}/bookings?view=refunds`, { waitUntil: "networkidle" });
    await ap
      .getByLabel(t("en", "admin.bk.refund.clearLabel"))
      .first()
      .fill("Called the owner and the tenant; refund sent on 12 Dec");
    await ap
      .getByRole("button", { name: t("en", "admin.bk.refund.clear") })
      .first()
      .click();
    await settle(ap);
    await ap.goto(`${ADMIN}/bookings?view=refunds&state=cleared`, { waitUntil: "networkidle" });
    await settle(ap);
    await ap.screenshot({ path: `${outDir}7-admin-cleared-390-en.png`, fullPage: true });
  } finally {
    await ctx.close();
  }
});
