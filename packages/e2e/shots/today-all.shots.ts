import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Owner Today shows all properties, with a property filter (Srini, request 2026-12-13; phone walk finding C),
// against the running local stack (`pnpm local:up`, freshly seeded: the demo tenant's request to book waits at Sri
// Sai Ladies Hostel). The header switcher stays on Ashoka Men's PG, so the request is at a property the header does
// NOT show: it must still appear under "All properties", with its property name.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts today-all.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-14-today-all/", import.meta.url));
const OWNER = "+919000010001"; // Ramesh K., Sri Sai Hostels (seed)
const HEADER = "Ashoka Men's PG";
const REQUEST_AT = "Sri Sai Ladies Hostel";
const SIZES = [
  { width: 390, height: 844 },
  { width: 1366, height: 768 },
] as const;

test.setTimeout(600_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function shot(page: Page, name: string, lang: string): Promise<void> {
  await settle(page);
  mkdirSync(outDir, { recursive: true });
  const file = `${name}-${lang}-${page.viewportSize()?.width}.png`;
  await page.screenshot({ path: `${outDir}${file}` });
  console.log(`${file}: ${page.url()}`);
}

test("Today shows all properties, filters to one, and leaves the header switcher alone", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: SIZES[0] });
  await useEnglish(context);
  const page = await context.newPage();
  await loginWithOtp(page, WEB_URL, OWNER);
  await page.waitForURL(/\/owner/);
  // Header switcher on Ashoka Men's PG.
  const switcher = page.getByLabel(en("oc.switchProperty"));
  const value = await switcher.locator("option", { hasText: HEADER }).getAttribute("value");
  if (value && (await switcher.inputValue()) !== value) {
    await switcher.selectOption(value);
    await page.waitForLoadState("networkidle");
  }
  for (const lang of ["en", "te"] as const) {
    await context.addCookies([
      { name: "nivasgo-locale", value: lang, url: WEB_URL },
      { name: "nivasgo-admin-locale", value: lang, url: ADMIN_URL },
    ]);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.goto(`${WEB_URL}/owner`);
      await settle(page);
      const needs = page.locator("section[aria-labelledby=needs-you-now]");
      if (lang === "en") {
        await expect(needs.getByText(REQUEST_AT).first()).toBeVisible();
        await expect(page.getByLabel(en("today.showProperties"))).toBeVisible();
      }
      await shot(page, "today-all", lang);
    }
  }
  // Filter to the header's property: the request at the other property is gone; the header is unchanged.
  await context.addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);
  await page.setViewportSize(SIZES[0]);
  await page.goto(`${WEB_URL}/owner`);
  await page.getByLabel(en("today.showProperties")).selectOption({ label: HEADER });
  await page.waitForURL(/p=/);
  await settle(page);
  await expect(
    page.locator("section[aria-labelledby=needs-you-now]").getByText(REQUEST_AT),
  ).toHaveCount(0);
  await expect(page.getByLabel(en("oc.switchProperty"))).toHaveValue(value ?? "");
  await shot(page, "today-one-property", "en");
});
