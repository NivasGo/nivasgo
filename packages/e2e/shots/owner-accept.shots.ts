import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Accept sheet and Undo (Srini, owner walk fixes 2026-12-07, items 1 and 2), against the running local stack
// (`pnpm local:up`, freshly seeded: the demo tenant's request to book waits at Sri Sai Ladies Hostel). Real captures
// (docs/PLAYBOOK.md H1), the window as a person sees it.
//   $env:ACCEPT_PHASE = "before"   # main: Today's request item and Requests with Accept (nothing is clicked)
//   $env:ACCEPT_PHASE = "after"    # this branch: item, sheet, toast with Undo (te 390 and en 1366 are undone),
//                                  # then accepted on a 390 phone and the bed it held, on Requests and the bed map
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts owner-accept.shots.ts

const PHASE = process.env.ACCEPT_PHASE === "after" ? "after" : "before";
const outDir = fileURLToPath(
  new URL(`../../../docs/qa/2026-12-07-owner-walk/${PHASE}/`, import.meta.url),
);
const OWNER = "+919000010001"; // Ramesh K., Sri Sai Hostels (seed)
const PROPERTY = "Sri Sai Ladies Hostel"; // the seeded request to book waits here
const PHONE = { width: 390, height: 844 };
const LAPTOP = { width: 1366, height: 768 };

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

async function shot(page: Page, name: string, lang: string): Promise<void> {
  await settle(page);
  const w = page.viewportSize()?.width ?? 0;
  mkdirSync(outDir, { recursive: true });
  const file = `local-fresh-${PHASE}-${name}-${lang}-${w}.png`;
  await page.screenshot({ path: `${outDir}${file}` });
  console.log(`${file}: ${page.url()}`);
}

/** The request item on Today, scrolled into view. */
async function todayItem(page: Page) {
  await page.goto(`${WEB_URL}/owner`);
  await settle(page);
  const section = page.locator("section[aria-labelledby=needs-you-now]");
  await section.scrollIntoViewIfNeeded();
  return section;
}

/** Accept on Today: the sheet, then confirm, then the toast; Undo puts the request back when asked. */
async function acceptOnToday(page: Page, lang: "en" | "te", undo: boolean): Promise<void> {
  const section = await todayItem(page);
  await shot(page, "today-item", lang);
  await section.getByTestId("accept-open").first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await shot(page, "accept-sheet", lang);
  await sheet.getByTestId("accept-confirm").click();
  const toast = page.getByTestId("owner-toast");
  await expect(toast).toBeVisible();
  await shot(page, "toast-undo", lang);
  if (undo) {
    await toast.getByRole("button").first().click();
    await expect(toast.getByRole("button")).toHaveCount(0, { timeout: 15_000 });
    await shot(page, "toast-undone", lang);
    await expect(toast).toBeHidden({ timeout: 15_000 });
  }
}

test(`owner accept sheet (${PHASE})`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: LAPTOP });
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

  if (PHASE === "before") {
    for (const [size, lang] of [
      [PHONE, "en"],
      [LAPTOP, "en"],
      [PHONE, "te"],
    ] as const) {
      await language(page, lang);
      await page.setViewportSize(size);
      await todayItem(page);
      await shot(page, "today-item", lang);
      await page.goto(`${WEB_URL}/owner/requests`);
      await shot(page, "requests", lang);
      const accept = page.getByRole("button", { name: /Accept & hold|అంగీకరించి/ }).first();
      await accept.scrollIntoViewIfNeeded();
      await shot(page, "requests-accept", lang);
    }
    return;
  }

  // After: Telugu phone and English laptop are undone, so the same request is answered last on an English phone.
  await language(page, "te");
  await page.setViewportSize(PHONE);
  await acceptOnToday(page, "te", true);
  await language(page, "en");
  await page.setViewportSize(LAPTOP);
  await acceptOnToday(page, "en", true);
  await page.setViewportSize(PHONE);
  await acceptOnToday(page, "en", false);

  // Which bed was held: on Requests (the accepted request) and on the bed map, at each size.
  for (const [size, lang] of [
    [PHONE, "en"],
    [LAPTOP, "en"],
    [PHONE, "te"],
  ] as const) {
    await language(page, lang);
    await page.setViewportSize(size);
    await page.goto(`${WEB_URL}/owner/requests`);
    await shot(page, "requests-held", lang);
    await page.goto(`${WEB_URL}/owner/beds`);
    await settle(page);
    const held = page.getByText(lang === "en" ? en("bed.held") : "బుకింగ్ కోసం ఉంచబడింది").first();
    await held.scrollIntoViewIfNeeded().catch(() => undefined);
    await shot(page, "bedmap-held", lang);
  }
});
