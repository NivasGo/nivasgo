import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { expect, test } from "@playwright/test";
import { WEB_URL } from "../stack";
import { loginWithOtp, useEnglish } from "../tests/helpers";
import { acceptedBooking, useRateLimitReset } from "../tests/upi-helpers";

// ADR 0034 D7: a booking amount is paid online only within 30 days of the move-in. A tenant whose accepted booking
// moves in 40 days from now sees why Pay online isn't offered yet. Web at 360 and 390, English and Telugu, on the
// running local stack (`pnpm local:up`).
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts booking-online-window.shots.ts

const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-13-booking-window/", import.meta.url),
);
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

useRateLimitReset(() => sql("DELETE FROM rate_limit_events"));

for (const { width, lang } of COMBOS) {
  test(`booking amount: Pay online opens 30 days before the move-in (${width} ${lang})`, async ({
    browser,
  }) => {
    const s = await acceptedBooking("Kiran", 40);
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      await useEnglish(context);
      const page = await context.newPage();
      sql("DELETE FROM rate_limit_events");
      await loginWithOtp(page, WEB_URL, s.phone);
      await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
      await page.goto(`${WEB_URL}/payment/choose?booking=${s.bookingRef}`, {
        waitUntil: "networkidle",
      });
      const why = page.getByText(t(lang, "upay.reason.online_move_in_far")).first();
      await expect(why).toBeVisible();
      await why.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      mkdirSync(outDir, { recursive: true });
      await page.screenshot({ path: `${outDir}tenant-pay-online-far-${width}-${lang}.png` });
    } finally {
      await context.close();
    }
  });
}
