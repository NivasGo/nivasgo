import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";

// Before PROD: the rewritten legal pages, the grievance officer card, Contact us with the company details, delete
// account and the footer, at 390 px in English, Telugu and Hindi and at 1366 px in English, against the local stack (`pnpm dev`).
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts public-pages.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2027-01-01-public-pages/", import.meta.url));
const LANGS = ["en", "te", "hi"] as const;
const WIDTHS = [390, 1366] as const;
const PAGES = [
  ["privacy", "/legal/privacy"],
  ["terms", "/legal/terms"],
  ["refunds", "/legal/refunds"],
  ["grievance", "/legal/grievance"],
  ["contact", "/contact"],
  ["delete-account", "/delete-account"],
] as const;

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

async function pageAt(browser: Browser, lang: string, width: number): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width, height: width < 768 ? 844 : 900 },
  });
  await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
  return context.newPage();
}

for (const lang of LANGS) {
  for (const width of WIDTHS.filter((w) => lang === "en" || w === 390)) {
    test(`public pages ${lang} ${width}`, async ({ browser }) => {
      const page = await pageAt(browser, lang, width);
      mkdirSync(outDir, { recursive: true });
      for (const [name, path] of PAGES) {
        await page.goto(`${WEB_URL}${path}`);
        await page.waitForTimeout(1500);
        await page.screenshot({ path: `${outDir}${lang}-${name}-${width}.png`, fullPage: true });
      }
      // The footer on its own, so the operator line and the hidden store badges are readable.
      await page.goto(`${WEB_URL}/`);
      await page.waitForTimeout(1500);
      await page
        .locator("footer")
        .last()
        .screenshot({ path: `${outDir}${lang}-footer-${width}.png` });
      await page.context().close();
    });
  }
}
