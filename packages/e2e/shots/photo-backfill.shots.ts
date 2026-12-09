import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { loginWithOtp } from "../tests/helpers";

// Photo backfill (photo editor PR 5): search and a listing before and after `python -m jobs.photo_backfill` at 390
// and 1366; after it, also the owner's Today prompt "We fitted your photos" and Check crops, en + te. Evidence
// only; CI never runs it. Against the local stack (`pnpm local:up`, web on :3200):
//   $env:E2E_WEB_URL="http://localhost:3200"; $env:E2E_MAILPIT_URL="http://localhost:8225"
//   $env:PHASE="before"; pnpm --filter @nivasgo/e2e shots photo-backfill.shots.ts      (then run the job)
//   $env:PHASE="after";  pnpm --filter @nivasgo/e2e shots photo-backfill.shots.ts
const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3200";
const PHASE = process.env.PHASE ?? "after";
const OWNER = "+919000010001"; // Ramesh K., Sri Sai Hostels (seed)
const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-09-photo-backfill/", import.meta.url),
);
mkdirSync(outDir, { recursive: true });
const SIZES = [390, 1366] as const;
const shot = (name: string) => `${outDir}local-fresh-${PHASE}-${name}.png`;

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);

async function settle(page: Page): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.7)));
    await page.waitForTimeout(120);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(400);
}

async function open(browser: Browser, w: number, locale: "en" | "te"): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: w, height: w < 768 ? 844 : 768 } });
  await context.addCookies([{ name: "nivasgo-locale", value: locale, url: WEB }]);
  return context.newPage();
}

for (const w of SIZES) {
  test(`tenant search and listing ${w}`, async ({ browser }) => {
    const page = await open(browser, w, "en");
    await page.goto(`${WEB}/search?city=hyderabad`);
    await settle(page);
    await page.screenshot({ path: shot(`search-en-${w}`) });
    const href = await page.locator('a[href^="/listing/"]').first().getAttribute("href");
    await page.goto(`${WEB}${href}`);
    await settle(page);
    await page.screenshot({ path: shot(`listing-en-${w}`) });
    // Every photo the page shows loads (no broken image), before and after the job.
    const broken = await page
      .locator("img")
      .evaluateAll(
        (els) =>
          (els as HTMLImageElement[]).filter((e) => e.complete && e.naturalWidth === 0).length,
      );
    expect(broken).toBe(0);
    await page.context().close();
  });
}

if (PHASE === "after") {
  for (const locale of ["en", "te"] as const) {
    test(`owner Today prompt and Check crops ${locale}`, async ({ browser }) => {
      const page = await open(browser, 1366, locale);
      await page.context().addCookies([{ name: "nivasgo-locale", value: "en", url: WEB }]);
      await loginWithOtp(page, WEB, OWNER);
      await page.context().addCookies([{ name: "nivasgo-locale", value: locale, url: WEB }]);
      for (const w of SIZES) {
        await page.setViewportSize({ width: w, height: w < 768 ? 844 : 768 });
        await page.goto(`${WEB}/owner`);
        await settle(page);
        await expect(page.locator('a[href="/owner/listing/check-crops"]').first()).toBeVisible();
        await page.screenshot({ path: shot(`today-${locale}-${w}`) });
        await page.goto(`${WEB}/owner/listing/check-crops`);
        await settle(page);
        await page.screenshot({ path: shot(`check-crops-${locale}-${w}`) });
      }
      await page.context().close();
    });
  }
}
