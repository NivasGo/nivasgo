import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits, randomPhone } from "../stack";
import { en, loginWithOtp, openOwnerPage, useEnglish } from "../tests/helpers";

// Phone walk items D, E, G (2026-12-14), against the local stack built from this branch (`pnpm local:up`; its
// ports go in E2E_WEB_URL, E2E_API_URL, E2E_MAILPIT_URL): search by a full property's name, a full listing, and
// "Did the visit happen?" on Today and Requests (the stack's test clock moves to two hours after the slot).
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts item5.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-14-item5/", import.meta.url));
const PG = "Sri Sai Ladies Hostel";
const SIZES = [
  { width: 390, height: 844 },
  { width: 1366, height: 768 },
] as const;
const FULL_PG_SLUG = "trident-men-s-pg-kukatpally-d488e";

test.describe.configure({ mode: "serial" });
test.setTimeout(900_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

const sql = (q: string): string =>
  execFileSync(
    "docker",
    ["exec", "nivasgo-local-postgres-1", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q],
    { encoding: "utf8" },
  ).trim();
const clockCmd = (...args: string[]): string =>
  execFileSync(
    "docker",
    ["exec", "nivasgo-local-api-1", "python", "-m", "jobs.test_clock", ...args],
    {
      encoding: "utf8",
    },
  ).trim();

async function shot(page: Page, name: string, lang: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(400);
  mkdirSync(outDir, { recursive: true });
  const file = `${lang}-${name}-${page.viewportSize()?.width ?? 0}.png`;
  await page.screenshot({ path: `${outDir}${file}`, fullPage: false });
  console.log(file);
}

async function setLang(context: BrowserContext, lang: "en" | "te"): Promise<void> {
  await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
}

test("search by a full property's name and a full listing", async ({ browser }) => {
  for (const size of SIZES)
    for (const lang of ["en", "te"] as const) {
      const context = await browser.newContext({ viewport: size });
      await setLang(context, lang);
      const page = await context.newPage();
      await page.goto(`${WEB_URL}/search?city=hyderabad&q=trident`, { waitUntil: "networkidle" });
      await expect(page.locator("main article").first()).toBeVisible();
      await page
        .locator("main article")
        .first()
        .evaluate((el) => el.scrollIntoView({ block: "end" }));
      await shot(page, "search-name", lang);
      await page.goto(`${WEB_URL}/listing/${FULL_PG_SLUG}`, { waitUntil: "networkidle" });
      await shot(page, "listing-full", lang);
      await context.close();
    }
});

test("Did the visit happen? on Today and Requests, then the tenant sees Completed", async ({
  browser,
}) => {
  try {
    clearRateLimits();
    const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await useEnglish(tctx);
    const tenant = await tctx.newPage();
    await loginWithOtp(tenant, WEB_URL, randomPhone(), { name: "Anil Kumar" });
    await expect(tenant).not.toHaveURL(/\/login/);
    await tenant.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
    await tenant.locator("main article h2 a", { hasText: PG }).first().click();
    await tenant.waitForLoadState("networkidle");
    await tenant
      .getByRole("link", { name: en("scheduleVisit") })
      .first()
      .click();
    await tenant
      .getByRole("group", { name: en("visit.hours") })
      .getByRole("button")
      .first()
      .click();
    await tenant.getByRole("button", { name: /^Schedule visit · / }).click();
    await expect(tenant).toHaveURL(/\/bookings\?sent=1/);

    const octx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    await useEnglish(octx);
    const owner = await octx.newPage();
    clearRateLimits();
    await loginWithOtp(owner, WEB_URL, SEED_OWNER_PHONE);
    await openOwnerPage(owner, "/owner/requests", PG);
    const card = owner.locator("article", { hasText: "Anil" }).first();
    await card.getByRole("button", { name: en("owner.confirmVisit") }).click();
    await expect(card.getByText(en("visit.confirmed"))).toBeVisible();

    // Two hours after the slot, on the stack's test clock.
    const slotEpoch = Number(
      sql(
        "select extract(epoch from slot_at) from visits where status = 'confirmed' order by created_at desc limit 1",
      ),
    );
    clockCmd("advance", String((slotEpoch - Date.now() / 1000 + 2 * 3600) / 86400));

    // The property is chosen in English; Telugu pages reuse it (the switcher's label is Telugu there).
    await openOwnerPage(owner, "/owner/requests", PG);
    for (const size of SIZES)
      for (const lang of ["en", "te"] as const) {
        await octx.clearCookies({ name: "nivasgo-locale" });
        await setLang(octx, lang);
        await owner.setViewportSize(size);
        await owner.goto(`${WEB_URL}/owner`, { waitUntil: "networkidle" });
        await owner.locator("section[aria-labelledby=needs-you-now]").scrollIntoViewIfNeeded();
        await shot(owner, "visit-prompt-today", lang);
        await owner.goto(`${WEB_URL}/owner/requests`, { waitUntil: "networkidle" });
        await shot(owner, "visit-prompt-requests", lang);
      }
    await octx.clearCookies({ name: "nivasgo-locale" });
    await setLang(octx, "en");
    await owner.setViewportSize({ width: 1366, height: 768 });
    await owner.goto(`${WEB_URL}/owner`, { waitUntil: "networkidle" });
    const rows = owner.locator("section[aria-labelledby=needs-you-now] li", { hasText: "Anil" });
    const before = await rows.count();
    await rows
      .first()
      .getByRole("button", { name: en("visit.happened.yes") })
      .click();
    await expect(rows).toHaveCount(before - 1);

    for (const size of SIZES)
      for (const lang of ["en", "te"] as const) {
        await tctx.clearCookies({ name: "nivasgo-locale" });
        await setLang(tctx, lang);
        await tenant.setViewportSize(size);
        await tenant.goto(`${WEB_URL}/bookings`, { waitUntil: "networkidle" });
        await shot(tenant, "tenant-completed", lang);
      }
  } finally {
    clockCmd("reset");
  }
});
