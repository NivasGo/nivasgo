import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Owner experience pass (Srini, 2026-12-07): the owner console as it is BEFORE the pass, as the seed owner of
// Ashoka Men's PG, against the running local stack (`pnpm local:up`). Real captures (docs/PLAYBOOK.md H1).
//   $env:QA_PHASE = "before"; pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts owner-pass-before.shots.ts
// QA_PHASE=after captures Today (en 390/768/1366, te 390/1366) and Plan & billing into after/.

const PHASE = process.env.QA_PHASE === "after" ? "after" : "before";
const outDir = fileURLToPath(
  new URL(`../../../docs/qa/2026-12-07-owner-pass/${PHASE}/`, import.meta.url),
);
const OWNER = "+919000010001"; // Ramesh K., Sri Sai Hostels: runs Ashoka Men's PG (seed)
const PROPERTY = "Ashoka Men's PG";
const SIZES = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1366, height: 768 },
] as const;

test.setTimeout(600_000);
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
  // The window as a person sees it (what is visible without scrolling).
  await page.screenshot({ path: `${outDir}local-fresh-${PHASE}-${name}-${lang}-${w}.png` });
  console.log(`${name}-${lang}-${w}: ${page.url()}`);
}

test(`owner console ${PHASE} the owner pass`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await useEnglish(context);
  const page = await context.newPage();
  await loginWithOtp(page, WEB_URL, OWNER);
  await page.waitForURL(/\/owner/);
  // Ashoka Men's PG in the header's property switcher.
  await page.goto(`${WEB_URL}/owner`);
  const switcher = page.getByLabel(en("oc.switchProperty"));
  const value = await switcher.locator("option", { hasText: PROPERTY }).getAttribute("value");
  if (value && (await switcher.inputValue()) !== value) {
    await switcher.selectOption(value);
    await page.waitForLoadState("networkidle");
  }
  await context.clearCookies({ name: "nivasgo-owner-nav" });

  if (PHASE === "before") {
    const screens: [string, string][] = [
      ["/owner", "today"],
      ["/owner/residents", "residents"],
      ["/owner/requests", "requests"],
      ["/owner/money", "money"],
      ["/owner/book", "income-expenses"],
      ["/owner/staff", "staff"],
      ["/owner/team", "team"],
      ["/owner/billing", "billing"],
    ];
    for (const size of SIZES) {
      await page.setViewportSize(size);
      for (const [path, name] of screens) await shot(page, path, name, "en");
      if (size.width < 768) await shot(page, "/owner/more", "more", "en");
    }
    await language(page, "te");
    await page.setViewportSize(SIZES[0]);
    await shot(page, "/owner", "today", "te");
    return;
  }

  for (const size of SIZES) {
    await page.setViewportSize(size);
    await shot(page, "/owner", "today", "en");
  }
  await page.setViewportSize(SIZES[0]);
  await shot(page, "/owner/billing", "billing", "en");
  await page.setViewportSize(SIZES[2]);
  await shot(page, "/owner/billing", "billing", "en");
  await language(page, "te");
  for (const size of [SIZES[0], SIZES[2]]) {
    await page.setViewportSize(size);
    await shot(page, "/owner", "today", "te");
  }
  await page.setViewportSize(SIZES[0]);
  await shot(page, "/owner/billing", "billing", "te");
});
