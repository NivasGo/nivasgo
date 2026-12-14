import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { expect, test } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL } from "../stack";
import { loginWithOtp } from "../tests/helpers";
import { useRateLimitReset } from "../tests/upi-helpers";

// Rent day (docs/adr/0035) as built, on the running local stack (`pnpm local:up`): the owner's "When rent is due"
// card in Payment settings, move-in day (default) then a fixed date, at 390 and 1366, English and Telugu.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts rent-day.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-14-rent-day/", import.meta.url));

function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", "nivasgo-local-postgres-1", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", query],
    { encoding: "utf8" },
  ).trim();
}

useRateLimitReset(() => sql("DELETE FROM rate_limit_events"));
test.setTimeout(300_000);

test("owner chooses when rent is due", async ({ browser }) => {
  mkdirSync(outDir, { recursive: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await loginWithOtp(page, WEB_URL, SEED_OWNER_PHONE);
  for (const lang of ["en", "te"] as const) {
    await ctx.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
    for (const w of [390, 1366]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${WEB_URL}/owner/payments/settings`, { waitUntil: "networkidle" });
      const card = page.locator("#rent-day");
      await card.getByRole("radio", { name: t(lang, "uo.ps.rentDayMoveIn") }).check();
      await page.waitForLoadState("networkidle");
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${outDir}1-move-in-day-${w}-${lang}.png` });
      await card.getByRole("radio", { name: t(lang, "uo.ps.rentDayFixed") }).check();
      await card.getByRole("combobox").selectOption("5");
      await expect(card.getByRole("combobox")).toHaveValue("5");
      await expect(page.getByText(t(lang, "uo.ps.saved"))).toBeVisible();
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${outDir}2-fixed-5-${w}-${lang}.png` });
    }
  }
  // Leave the demo operator on the default.
  await page.locator("#rent-day").getByRole("radio").first().check();
  await ctx.close();
});
