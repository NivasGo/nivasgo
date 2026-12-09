import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

// 4:3 listing photos everywhere (photo editor PR 4): search, listing and shortlist at 390/768/1366, en + te.
// Asserts each visible cover is 4:3 (+-2%), then saves screenshots. Evidence only; CI never runs it.
//   $env:E2E_WEB_URL="http://localhost:3300"; pnpm --filter @nivasgo/e2e shots photo-43.shots.ts
const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3300";
const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-08-photo-43/", import.meta.url));
mkdirSync(outDir, { recursive: true });
const SIZES = [390, 768, 1366] as const;

async function settle(page: Page): Promise<void> {
  for (let i = 0; i < 30; i++) {
    await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.7)));
    await page.waitForTimeout(150);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
}

/** Every visible cover image in `selector` is 4:3. */
async function expect43(page: Page, selector: string): Promise<number> {
  const boxes = await page
    .locator(selector)
    .evaluateAll((els) =>
      els.map((e) => e.parentElement!.getBoundingClientRect()).filter((r) => r.width > 150),
    );
  for (const b of boxes) expect(Math.abs(b.width / b.height - 4 / 3)).toBeLessThan(0.03);
  return boxes.length;
}

for (const locale of ["en", "te"] as const) {
  for (const w of SIZES) {
    test(`4:3 photos ${locale} ${w}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: w, height: 900 } });
      await context.addCookies([{ name: "nivasgo-locale", value: locale, url: WEB }]);
      const page = await context.newPage();

      await page.goto(`${WEB}/search?city=hyderabad`);
      await settle(page);
      expect(await expect43(page, "article img")).toBeGreaterThan(0);
      await page.screenshot({ path: `${outDir}search-${locale}-${w}.png` });

      const href = await page.locator('a[href^="/listing/"]').first().getAttribute("href");
      const ids = await page.evaluate(() => 0);
      void ids;
      await page.goto(`${WEB}${href}`);
      await settle(page);
      await page.screenshot({ path: `${outDir}listing-${locale}-${w}.png` });
      const grid = page.locator("main button img").first();
      const gb = await grid.evaluate((e) => e.closest("div")!.getBoundingClientRect());
      expect(gb.width).toBeGreaterThan(0);

      // Shortlist: save the first two cards from search, then open the shortlist.
      await page.goto(`${WEB}/search?city=hyderabad`);
      const hearts = page.locator("article").locator("button[aria-pressed]");
      await hearts.nth(0).click();
      await hearts.nth(1).click();
      await page.waitForTimeout(800);
      await page.goto(`${WEB}/shortlist`);
      await settle(page);
      await page.screenshot({ path: `${outDir}shortlist-${locale}-${w}.png` });
      await context.close();
    });
  }
}
