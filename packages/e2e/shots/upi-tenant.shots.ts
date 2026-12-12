import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { loginWithOtp, useEnglish } from "../tests/helpers";
import {
  acceptedBooking,
  api,
  apiLogin,
  newestOrder,
  ownerNotReceivedReady,
  ownerReceived,
  ownerRefund,
  resolveReportSql,
  tenantCancels,
  useRateLimitReset,
  type Setup,
} from "../tests/upi-helpers";

// Pay by UPI, the tenant's side (UPI PR 4), on the running local stack (`pnpm local:up`): web at 360 and 390 in English
// and Telugu, walking Pay by UPI -> I've paid -> waiting -> not received -> pay again -> confirmed -> a problem
// reported and answered -> refunded, then a hold that ends before paying (expired), a payment that arrives after the
// hold ended (late), and the pay link page logged out and in. The owner's answers go through the API; support's
// answer is written to the database (the admin console needs TOTP). Real captures (docs/PLAYBOOK.md H1).
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts upi-tenant.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-12-upi-tenant/", import.meta.url));
const COMBOS = [
  { width: 360, lang: "en" },
  { width: 360, lang: "te" },
  { width: 390, lang: "en" },
  { width: 390, lang: "te" },
] as const;

test.describe.configure({ mode: "serial" });
test.setTimeout(900_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

/** SQL on the local stack's database. */
function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", "nivasgo-local-postgres-1", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", query],
    { encoding: "utf8" },
  ).trim();
}

/** The hold ends before the tenant paid: the worker's expiry runs for this booking only. */
function endHold(bookingRef: string): void {
  if (!/^BK-[2-9A-HJ-NP-Z]{6}$/.test(bookingRef)) throw new Error("not a booking reference");
  sql(
    `UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE ref = '${bookingRef}'`,
  );
  // An order not yet paid ends with the hold it was made for.
  sql(
    `UPDATE payment_orders SET expires_at = now() - interval '1 minute'
      WHERE status = 'created' AND booking_id = (SELECT id FROM bookings WHERE ref = '${bookingRef}')`,
  );
  execFileSync(
    "docker",
    [
      "exec",
      "nivasgo-local-api-1",
      "python",
      "-c",
      "import psycopg; from psycopg.rows import dict_row; from app.config import settings; from app import requests; " +
        "c = psycopg.connect(settings.database_url, autocommit=True, row_factory=dict_row); " +
        "print(requests.expire_due(c))",
    ],
    { encoding: "utf8" },
  );
}

useRateLimitReset(() => sql("DELETE FROM rate_limit_events"));

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function capture(page: Page, name: string, lang: string): Promise<void> {
  await settle(page);
  mkdirSync(outDir, { recursive: true });
  // "Not now" on the set-a-password bar (it has nothing to do with paying), then the window as tall as the page, so
  // the header and the bottom bar show once, as on a phone scrolled to the end.
  const notNow = page.getByRole("button", { name: t(lang, "prompt.password.notNow") });
  if (await notNow.isVisible().catch(() => false)) await notNow.click();
  const size = page.viewportSize()!;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: size.width, height: Math.max(size.height, height) });
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);
  await page.screenshot({
    path: `${outDir}local-fresh-${name}-${size.width}-${lang}.png`,
    type: "png",
  });
  await page.setViewportSize(size);
}

async function tenantPage(browser: Browser, s: Setup, width: number, lang: "en" | "te") {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await useEnglish(context); // log in in English; the language is switched afterwards
  const page = await context.newPage();
  sql("DELETE FROM rate_limit_events");
  await loginWithOtp(page, WEB_URL, s.phone);
  await expect(page).not.toHaveURL(/\/login/);
  await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
  return { page, context };
}

for (const { width, lang } of COMBOS) {
  const tag = `${width} ${lang}`;

  test(`walk: choose, pay, waiting, not received, confirmed, a problem, refunded (${tag})`, async ({
    browser,
  }) => {
    const s = await acceptedBooking("Priya");
    const { page, context } = await tenantPage(browser, s, width, lang);
    const detail = () => page.getByRole("region", { name: s.property }).first();
    try {
      await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
      await capture(page, "0-bookings-pay", lang);
      await page.getByTestId("pay-booking").click();
      await expect(page.getByTestId("choose-upi")).toBeVisible();
      await capture(page, "1-choose", lang);

      await page.getByTestId("choose-upi").click();
      await expect(page.getByTestId("upi-id")).toBeVisible();
      await capture(page, "2-pay-by-upi", lang);
      await page.getByTestId("upi-show-qr").click();
      await expect(page.getByTestId("upi-qr")).toBeVisible();
      await capture(page, "2b-pay-by-upi-qr", lang);

      await page.getByTestId("upi-report-open").click();
      await page
        .getByLabel(t(lang, "upay.report.what"))
        .fill("My UPI app shows a different name than the one on this page, so I did not pay.");
      await capture(page, "2c-wrong-name-report", lang);
      await page.getByRole("button", { name: t(lang, "upay.report.send") }).click();
      await expect(page.getByTestId("upi-report")).toHaveAttribute("data-status", "open");
      await capture(page, "2d-wrong-name-reported", lang);
      sql(
        `UPDATE disputes SET status = 'resolved', resolution = 'We checked: the name is right. Please pay.',
           resolved_by = (SELECT id FROM users WHERE phone = '+919000019994'), resolved_at = now()
         WHERE payment_order_id = (SELECT id FROM payment_orders WHERE ref = '${(await newestOrder(s)).ref}')`,
      );
      const order1 = await newestOrder(s);
      await page.getByTestId("upi-ref").fill("632145890123");
      await page.getByTestId("upi-paid").click();
      await expect(page.getByTestId("upi-state")).toHaveAttribute("data-state", "waiting");
      await capture(page, "3-waiting", lang);

      // A ready reason (stored as a code): the Telugu tenant reads it in Telugu.
      await ownerNotReceivedReady(s, order1.id, "amount_less");
      await page.reload({ waitUntil: "networkidle" });
      await expect(page.getByTestId("upi-state")).toHaveAttribute("data-state", "not_received");
      await capture(page, "4-not-received", lang);

      await page.getByTestId("upi-start-again").click();
      await expect(page.getByTestId("upi-id")).toBeVisible();
      const order2 = await newestOrder(s);
      await page.getByTestId("upi-paid").click();
      await expect(page.getByTestId("upi-state")).toHaveAttribute("data-state", "waiting");
      await ownerReceived(s, order2.id);
      await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
      await expect(detail().getByTestId("upi-state")).toHaveAttribute("data-state", "confirmed");
      await capture(page, "5-confirmed", lang);

      await detail().getByTestId("upi-report-open").click();
      await detail()
        .getByLabel(t(lang, "upay.report.what"))
        .fill("I paid twice from my UPI app and want one of the two back.");
      await capture(page, "6a-report-form", lang);
      await detail()
        .getByRole("button", { name: t(lang, "upay.report.send") })
        .click();
      await expect(detail().getByTestId("upi-report")).toHaveAttribute("data-status", "open");
      await capture(page, "6b-problem-reported", lang);
      sql(
        resolveReportSql(order2.ref, "We checked with the owner: one payment is refunded to you."),
      );
      await page.reload({ waitUntil: "networkidle" });
      await expect(detail().getByTestId("upi-report")).toHaveAttribute("data-status", "resolved");
      await capture(page, "6c-problem-answered", lang);

      await tenantCancels(s, "Plans changed");
      await ownerRefund(s, order2.id, "Booking cancelled, refunded to your UPI app");
      await page.goto(`${WEB_URL}/payment/upi/${order2.ref}`, { waitUntil: "networkidle" });
      await expect(page.getByTestId("upi-state")).toHaveAttribute("data-state", "refunded");
      await capture(page, "7-refunded", lang);
    } finally {
      await context.close();
    }
  });

  test(`expired: the hold ends before the tenant pays (${tag})`, async ({ browser }) => {
    const s = await acceptedBooking("Divya");
    const { page, context } = await tenantPage(browser, s, width, lang);
    try {
      await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
      await page.getByTestId("pay-booking").click();
      await page.getByTestId("choose-upi").click();
      await expect(page.getByTestId("upi-id")).toBeVisible();
      const order = await newestOrder(s);
      endHold(s.bookingRef);
      await page.goto(`${WEB_URL}/payment/upi/${order.ref}`, { waitUntil: "networkidle" });
      await expect(page.getByTestId("upi-state")).toHaveAttribute("data-state", "expired");
      await capture(page, "8-expired", lang);
    } finally {
      await context.close();
    }
  });

  test(`late: the payment arrives after the hold ended (${tag})`, async ({ browser }) => {
    const s = await acceptedBooking("Sneha");
    const { page, context } = await tenantPage(browser, s, width, lang);
    try {
      await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
      await page.getByTestId("pay-booking").click();
      await page.getByTestId("choose-upi").click();
      await page.getByTestId("upi-paid").click();
      await expect(page.getByTestId("upi-state")).toHaveAttribute("data-state", "waiting");
      const order = await newestOrder(s);
      endHold(s.bookingRef);
      await ownerReceived(s, order.id);
      await page.goto(`${WEB_URL}/payment/upi/${order.ref}`, { waitUntil: "networkidle" });
      await expect(page.getByTestId("upi-state")).toHaveAttribute("data-state", "late");
      await capture(page, "9-late", lang);
      // Clean up: the owner refunds it, which frees nothing else (the booking had expired).
      await ownerRefund(s, order.id, "The bed hold had ended, refunded to your UPI app");
    } finally {
      await context.close();
    }
  });

  test(`pay link page, logged out and logged in (${tag})`, async ({ browser }) => {
    const owner = await apiLogin("+919000010001");
    const period = new Date().toISOString().slice(0, 7);
    await api("POST", "/v1/billing/run", owner, { period });
    // A resident of Sri Sai Hostels with rent to pay (the number signs up as a tenant account on first login).
    const row = sql(
      `SELECT s.id || '|' || res.phone FROM stays s JOIN residents res ON res.id = s.resident_id
         JOIN stay_balances sb ON sb.stay_id = s.id JOIN beds b ON b.id = s.bed_id
         JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
         JOIN operators o ON o.id = p.operator_id
        WHERE o.name = 'Sri Sai Hostels' AND s.move_out_date IS NULL AND sb.rent_outstanding_paise > 0
        ORDER BY s.id LIMIT 1`,
    );
    const [stayId, phone] = row.split("|") as [string, string];
    const link = await api<{ url: string }>("POST", `/v1/stays/${stayId}/payment-link`, owner, {
      purpose: "rent",
      send: false,
    });
    const path = new URL(link.url).pathname;
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await useEnglish(context);
    const page = await context.newPage();
    try {
      await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
      await page.goto(`${WEB_URL}${path}`, { waitUntil: "networkidle" });
      await expect(page.getByTestId("pay-link-upi")).toContainText(/UPI/);
      await expect(page.getByText("ramesh.demo@nivasgo")).toHaveCount(0); // never before login
      await capture(page, "10-pay-link-logged-out", lang);

      await page.getByTestId("pay-link-upi").click(); // -> log in -> the rent's Pay by UPI
      await page.waitForURL(/\/login/);
      await context.addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);
      await page.reload({ waitUntil: "networkidle" });
      sql("DELETE FROM rate_limit_events");
      await loginWithOtp(page, WEB_URL, phone, { keepUrl: true, name: "Resident Demo" });
      await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
      await expect(page).toHaveURL(/\/payment\/upi\/PY-/);
      await capture(page, "11-rent-pay-by-upi", lang);
      await page.goto(`${WEB_URL}${path}`, { waitUntil: "networkidle" });
      await capture(page, "12-pay-link-logged-in", lang);
    } finally {
      await context.close();
    }
  });
}
