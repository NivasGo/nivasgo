import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Owner console design pass (Srini, owner experience pass 2026-12-07, item 5): the in-scope owner screens as the
// seed owner of Ashoka Men's PG, against the running local stack (`pnpm local:up`). Real captures (docs/PLAYBOOK.md
// H1): the window as a person sees it, English at 390, 768 and 1366, Telugu at 390 (Today also 1366).
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts owner-design.shots.ts
// SHOTS_FULL=1 also writes full-page captures (for review; not committed) to SHOTS_FULL_DIR.

const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-07-owner-pass/design/", import.meta.url),
);
const fullDir = process.env.SHOTS_FULL_DIR;
const OWNER = "+919000010001"; // Ramesh K., Sri Sai Hostels: runs Ashoka Men's PG (seed)
const PROPERTY = "Ashoka Men's PG";
const SIZES = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1366, height: 768 },
] as const;
const SCREENS: [string, string][] = [
  ["/owner", "today"],
  ["/owner/residents", "residents"],
  ["/owner/requests", "requests"],
  ["/owner/money", "money"],
  ["/owner/book", "income-expenses"],
  ["/owner/payments", "payments"],
  ["/owner/staff", "staff-logins"],
  ["/owner/tasks", "tasks"],
  ["/owner/complaints", "complaints"],
  ["/owner/billing", "billing"],
];

test.setTimeout(900_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function language(page: Page, lang: "en" | "te"): Promise<void> {
  await page.context().addCookies([
    { name: "nivasgo-locale", value: lang, url: WEB_URL },
    { name: "nivasgo-admin-locale", value: lang, url: ADMIN_URL },
  ]);
}

async function shot(page: Page, path: string, name: string, lang: string): Promise<void> {
  await page.goto(`${WEB_URL}${path}`);
  await settle(page);
  const w = page.viewportSize()?.width ?? 0;
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: `${outDir}local-fresh-design-${name}-${lang}-${w}.png` });
  if (fullDir) {
    mkdirSync(fullDir, { recursive: true });
    await page.screenshot({
      path: `${fullDir}/local-fresh-design-${name}-${lang}-${w}-full.png`,
      fullPage: true,
    });
  }
  console.log(`${name}-${lang}-${w}: ${page.url()}`);
}

test("owner console design pass", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await useEnglish(context);
  const page = await context.newPage();
  await loginWithOtp(page, WEB_URL, OWNER);
  await page.waitForURL(/\/owner/);
  await page.goto(`${WEB_URL}/owner`);
  const switcher = page.getByLabel(en("oc.switchProperty"));
  const value = await switcher.locator("option", { hasText: PROPERTY }).getAttribute("value");
  if (value && (await switcher.inputValue()) !== value) {
    await switcher.selectOption(value);
    await page.waitForLoadState("networkidle");
  }
  await context.clearCookies({ name: "nivasgo-owner-nav" });

  for (const size of SIZES) {
    await page.setViewportSize(size);
    for (const [path, name] of SCREENS) await shot(page, path, name, "en");
    if (size.width < 768) await shot(page, "/owner/more", "more", "en");
  }
  await language(page, "te");
  await page.setViewportSize(SIZES[0]);
  for (const [path, name] of SCREENS) await shot(page, path, name, "te");
  await shot(page, "/owner/more", "more", "te");
  await page.setViewportSize(SIZES[2]);
  await shot(page, "/owner", "today", "te");
});
