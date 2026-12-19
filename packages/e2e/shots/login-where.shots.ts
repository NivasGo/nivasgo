import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type Browser, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";

// Log in, sign up, admin log in and the Where picker (canvas 2026-12-19) at 360, 768 and 1366 in en, te and hi.
// Logged-out screens only: no account is used, so nothing personal is on any picture. Against a running stack
// (web 3100, admin 3101, API 8000, seeded):
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts login-where.shots.ts
process.env.E2E_WEB_URL ??= "http://localhost:3100";

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-19-login-where/", import.meta.url));
const LANGS = ["en", "te", "hi"] as const;
const SIZES = [
  { w: 360, h: 780 },
  { w: 768, h: 1024 },
  { w: 1366, h: 800 },
] as const;
type Lang = (typeof LANGS)[number];

test.setTimeout(600_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 60_000 });

async function pageAt(browser: Browser, lang: Lang, w: number, h: number): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: w, height: h } });
  await context.addCookies([
    { name: "nivasgo-locale", value: lang, url: WEB_URL },
    { name: "nivasgo-admin-locale", value: lang, url: ADMIN_URL },
  ]);
  return context.newPage();
}

async function shot(page: Page, name: string, lang: Lang, w: number, full = true) {
  await page.waitForTimeout(700);
  mkdirSync(outDir, { recursive: true });
  const file = `${name}-${lang}-${w}.png`;
  await page.screenshot({ path: `${outDir}${file}`, fullPage: full });
  console.log(file);
}

const TYPED: Record<Lang, string> = { en: "gachi", te: "గచ్చి", hi: "gachi" };

for (const lang of LANGS) {
  for (const { w, h } of SIZES) {
    test(`pages ${lang} ${w}`, async ({ browser }) => {
      const page = await pageAt(browser, lang, w, h);
      await page.goto(`${WEB_URL}/login`, { waitUntil: "load" });
      await shot(page, "login", lang, w);
      await page.goto(`${WEB_URL}/signup`, { waitUntil: "load" });
      await shot(page, "signup-tenant", lang, w);
      await page.getByTestId("signup-as-owner").click();
      await shot(page, "signup-owner", lang, w);
      await page.goto(`${ADMIN_URL}/login`, { waitUntil: "load" });
      await shot(page, "admin-login", lang, w);
      await page.context().close();
    });

    test(`where ${lang} ${w}`, async ({ browser }) => {
      const page = await pageAt(browser, lang, w, h);
      await page.goto(`${WEB_URL}/`, { waitUntil: "load" });
      const where = page.locator("input[role=combobox]").first();
      if (w < 768) {
        await where.click();
        await page.getByTestId("where-sheet").waitFor();
        await shot(page, "where-idle", lang, w, false);
        await page.getByTestId("where-sheet-input").fill(TYPED[lang]);
        await page.getByTestId("where-sheet").getByRole("option").first().waitFor();
        await shot(page, "where-typed", lang, w, false);
      } else {
        await where.fill(TYPED[lang]);
        await page.getByTestId("where-dropdown").getByRole("option").first().waitFor();
        await page.getByTestId("where-dropdown").scrollIntoViewIfNeeded();
        await shot(page, "where-typed", lang, w, false);
      }
      await page.context().close();
    });
  }
}
