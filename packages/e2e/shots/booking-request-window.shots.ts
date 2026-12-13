import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bookingRequestError, t } from "@nivasgo/i18n";
import { expect, test } from "@playwright/test";
import { WEB_URL, randomPhone } from "../stack";
import { loginWithOtp, useEnglish } from "../tests/helpers";

// ADR 0034 D7: where a booking amount can only be paid online, Request to book for a move-in more than 30 days away
// is refused with the date from which the bed can be requested. The seed owner's (Sri Sai first, else another of their properties with an available bed) booking amounts are switched to
// online only for this run (and restored after). Web at 360 and 390, English and Telugu, on the running local stack.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts booking-request-window.shots.ts

const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-13-booking-window/", import.meta.url),
);
const PG = "Sri Sai Ladies Hostel";
const COMBOS = [
  { width: 360, lang: "en" },
  { width: 360, lang: "te" },
  { width: 390, lang: "en" },
  { width: 390, lang: "te" },
] as const;

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);

const sql = (query: string) =>
  execFileSync(
    "docker",
    ["exec", "nivasgo-local-postgres-1", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", query],
    { encoding: "utf8" },
  ).trim();

const OP = `(SELECT operator_id FROM properties WHERE name = '${PG}' LIMIT 1)`;
let saved = "";

test.beforeAll(() => {
  saved = sql(
    `SELECT upi_enabled::int || ',' || online_enabled::int FROM operator_payment_settings
     WHERE operator_id = ${OP} AND purpose = 'booking_amount'`,
  );
  sql(`INSERT INTO operator_payment_settings (operator_id, purpose, upi_enabled, online_enabled, updated_by)
       SELECT ${OP}, 'booking_amount', false, true, g.user_id FROM role_grants g
       WHERE g.operator_id = ${OP} AND g.role = 'owner' LIMIT 1
       ON CONFLICT (operator_id, purpose) DO UPDATE SET upi_enabled = false, online_enabled = true`);
});

test.afterAll(() => {
  if (saved) {
    const [upi, online] = saved.split(",");
    sql(`UPDATE operator_payment_settings SET upi_enabled = ${upi === "1"}, online_enabled = ${online === "1"}
         WHERE operator_id = ${OP} AND purpose = 'booking_amount'`);
  } else
    sql(
      `DELETE FROM operator_payment_settings WHERE operator_id = ${OP} AND purpose = 'booking_amount'`,
    );
});

for (const { width, lang } of COMBOS) {
  test(`request to book 40 days out: refused with the date (${width} ${lang})`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      await useEnglish(context);
      const page = await context.newPage();
      sql("DELETE FROM rate_limit_events");
      await loginWithOtp(page, WEB_URL, randomPhone(), {
        name: `Lakshmi${Date.now() % 100000} E2E`,
      });
      const slug = sql(
        `SELECT p.slug FROM properties p WHERE p.operator_id = ${OP} AND p.listed AND EXISTS (
           SELECT 1 FROM bed_availability a WHERE a.property_id = p.id AND a.status = 'available')
         ORDER BY p.name = '${PG}' DESC, p.name LIMIT 1`,
      );
      await page.goto(`${WEB_URL}/listing/${slug}/request?type=book`, { waitUntil: "networkidle" });
      await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
      await page.reload({ waitUntil: "networkidle" });
      const moveIn = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
      await page.getByLabel(t(lang, "filters.moveIn")).fill(moveIn);
      await page.getByLabel(t(lang, "book.consent")).check();
      await page
        .locator("form")
        .getByRole("button", { name: t(lang, "requestToBook") })
        .click();
      const alert = page.locator("main").getByRole("alert");
      await expect(alert).toHaveText(
        bookingRequestError(lang, "booking_request_too_early", moveIn),
      );
      await alert.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      mkdirSync(outDir, { recursive: true });
      await page.screenshot({ path: `${outDir}tenant-request-far-${width}-${lang}.png` });
    } finally {
      await context.close();
    }
  });
}
