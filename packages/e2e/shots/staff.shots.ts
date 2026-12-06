import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Staff and expense claims (docs/adr/0032 §2) at 390 and 1366 for the QA report: the staff list, one person
// (salary, advance to recover, payments), adding a person, paying a salary that holds back part of an advance,
// expense claims waiting for the owner, approving one; Telugu at 390.
// Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-05-daily-ops"; pnpm exec playwright test -c playwright.shots.config.ts staff.shots.ts
// Files are named local-fresh-<screen>-<width>.png (H1: a capture of a fresh local stack); QA_PREFIX overrides.

const outDir = new URL(`../../../docs/qa/${process.env.QA_DIR ?? "book"}/`, import.meta.url);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = "+919000010001"; // Sri Sai Hostels (Ashoka Men's PG has a seeded month)
const WIDTHS = [390, 1366] as const;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  const w = page.viewportSize()?.width ?? 0;
  const file = new URL(`${PREFIX}${name}-${w}.png`, outDir);
  await page.screenshot({ path: file.pathname.replace(/^\/([A-Z]:)/, "$1"), fullPage: true });
  console.log(`${name}-${w}: ${page.url()}`);
}

async function person(browser: Browser, width: number): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    isMobile: phone,
    hasTouch: phone,
  });
  await useEnglish(context);
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error")
      console.log(`console error on ${page.url()}: ${m.text().slice(0, 200)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("/_next/"))
      console.log(`HTTP ${r.status()} ${r.url()}`);
  });
  return page;
}

/** Works on Ashoka Men's PG (the property with the seeded month), through the console's property switcher. */
async function pickAshoka(page: Page): Promise<void> {
  await page.goto(`${WEB_URL}/owner/book`);
  const picker = page.getByLabel(en("oc.switchProperty"));
  const value = await picker.locator("option", { hasText: "Ashoka" }).first().getAttribute("value");
  if (value) {
    await page.context().addCookies([{ name: "nivasgo-owner-p", value, url: WEB_URL }]);
  }
}

/** Opens a link by its href (a slow client-side navigation can't hang the run). */
async function follow(page: Page, selector: string, text: string): Promise<void> {
  const link = page.locator(selector, { hasText: text }).first();
  await link.waitFor({ timeout: 30_000 });
  await page.goto(`${WEB_URL}${await link.getAttribute("href")}`);
}

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

// One owner login for every screen (a second code to the same number within a minute is refused).
test("owner staff and expense claims at 390 and 1366, Telugu at 390", async ({ browser }) => {
  const page = await person(browser, 1366);
  await loginWithOtp(page, WEB_URL, OWNER);
  await pickAshoka(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.goto(`${WEB_URL}/owner/staff`);
    await shot(page, "staff");
    await page.goto(`${WEB_URL}/owner/staff?all=1`);
    await shot(page, "staff-all");
    await page.goto(`${WEB_URL}/owner/staff`);
    await follow(page, 'a[href^="/owner/staff/"]', "Ramu");
    await shot(page, "staff-member");
    await page.goto(`${WEB_URL}/owner/book/claims`);
    await shot(page, "claims");
  }

  // Pay Ramu's salary, holding back ₹500 of his advance.
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${WEB_URL}/owner/staff`);
  await follow(page, 'a[href^="/owner/staff/"]', "Ramu");
  await page.getByLabel(en("staff.pay.amount")).fill("5500");
  await page.getByLabel(en("staff.pay.recovered")).fill("500");
  await page.getByRole("button", { name: en("staff.pay.save") }).click();
  await page.waitForURL(/done=paid/);
  await shot(page, "staff-paid");

  // Add a person.
  await page.goto(`${WEB_URL}/owner/staff`);
  await page.getByLabel(en("staff.name")).fill("Suresh Kumar");
  await page.locator("select[name=job]").selectOption("security");
  await page.getByLabel(en("staff.salary")).fill("7,500");
  await page
    .getByRole("button", { name: en("staff.add") })
    .last()
    .click();
  await page.waitForURL(/done=added/);
  await shot(page, "staff-added");

  // Approve the warden's pending claim (paid back in cash).
  await page.goto(`${WEB_URL}/owner/book/claims`);
  await page
    .getByRole("button", { name: en("claims.approve") })
    .first()
    .click();
  await page.waitForURL(/done=approved/);
  await shot(page, "claims-approved");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "claims-approved");

  // Telugu at 390.
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await page.goto(`${WEB_URL}/owner/staff`);
  await shot(page, "staff-te");
  await follow(page, 'a[href^="/owner/staff/"]', "Ramu");
  await shot(page, "staff-member-te");
  await page.goto(`${WEB_URL}/owner/book/claims`);
  await shot(page, "claims-te");
});
