import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, logIn, useEnglish } from "../tests/helpers";

// Owner listing editor, location section, as the seed owner (Ashoka Men's PG) against `pnpm local:up`.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts owner-map.shots.ts
const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-19-owner-map/", import.meta.url));
const OWNER = "+919000010001";

test.setTimeout(300_000);

for (const size of [
  { width: 390, height: 844 },
  { width: 1366, height: 768 },
]) {
  test(`location map at ${size.width}`, async ({ browser }) => {
    mkdirSync(outDir, { recursive: true });
    const context = await browser.newContext({ viewport: size });
    await useEnglish(context);
    const page = await context.newPage();
    await logIn(page, WEB_URL, OWNER);
    await page.goto(`${WEB_URL}/owner/listing`);
    await page.waitForLoadState("networkidle");
    await page.getByLabel(en("oc.le.address")).fill("Gachibowli, Hyderabad");
    await page.getByRole("button", { name: en("oc.le.findOnMap") }).click();
    await page.locator("input[name=pin]").first().waitFor({ timeout: 30_000 });
    await page.locator("input[name=pin]").first().check();
    await page.waitForTimeout(500);
    const map = page.getByRole("button", { name: en("oc.le.findOnMap") });
    await map.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${outDir}owner-location-${size.width}-en.png` });
  });
}
