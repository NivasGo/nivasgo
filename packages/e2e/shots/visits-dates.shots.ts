import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { t } from "@nivasgo/i18n";
import { loginWithOtp } from "../tests/helpers";

// Schedule visit from an owner account and dates in Telugu (owner Plan & billing, admin audit log), web at 360.
// Evidence only, CI never runs it. Against the local stack (`pnpm local:up`):
//   $env:E2E_WEB_URL="http://localhost:3200"; $env:E2E_ADMIN_URL="http://localhost:3201"
//   $env:E2E_MAILPIT_URL="http://localhost:8225"; $env:OWN_SLUG="<a slug of Ramesh's>"; $env:OTHER_SLUG="<another operator's>"
//   pnpm --filter @nivasgo/e2e shots visits-dates.shots.ts
const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3200";
const ADMIN = process.env.E2E_ADMIN_URL ?? "http://localhost:3201";
const OWN = process.env.OWN_SLUG ?? "";
const OTHER = process.env.OTHER_SLUG ?? "";
const OWNER = "+919000010001";
const out = fileURLToPath(new URL("../../../docs/qa/2026-12-11-visits-dates/", import.meta.url));
mkdirSync(out, { recursive: true });

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);

async function scheduleVisit(page: Page, slug: string): Promise<void> {
  await page.goto(`${WEB}/listing/${slug}/request?type=visit`, { waitUntil: "networkidle" });
  await page
    .getByRole("group", { name: t("te", "visit.hours") })
    .getByRole("button")
    .first()
    .click();
  await page.locator("main form button[type=submit]").last().click();
}

test("owner schedules a visit at own and another property; Plan & billing in Telugu at 360", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await ctx.newPage();
  await loginWithOtp(page, WEB, OWNER);
  await ctx.addCookies([{ name: "nivasgo-locale", value: "te", url: WEB }]);

  await scheduleVisit(page, OWN);
  const alert = page
    .locator("main")
    .getByRole("alert")
    .filter({ hasText: t("te", "error.own_property_visit") });
  await expect(alert).toBeVisible();
  await alert.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${out}1-te-360-own-property-visit-refused.png` });

  await scheduleVisit(page, OTHER);
  await expect(page).toHaveURL(/\/bookings\?sent=1/);
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${out}2-te-360-visit-elsewhere-sent.png` });

  await page.goto(`${WEB}/owner/billing`, { waitUntil: "networkidle" });
  await page.screenshot({ path: `${out}3-te-360-owner-plan-billing.png`, fullPage: true });
  await ctx.close();
});

test("admin audit log dates in Telugu at 360", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await ctx.newPage();
  await loginWithOtp(page, ADMIN, "+919000019999");
  await page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 30_000 });
  await ctx.addCookies([{ name: "nivasgo-admin-locale", value: "te", url: ADMIN }]);
  await page.goto(`${ADMIN}/audit`, { waitUntil: "networkidle" });
  await page.screenshot({ path: `${out}4-te-360-admin-audit.png` });
  await ctx.close();
});
