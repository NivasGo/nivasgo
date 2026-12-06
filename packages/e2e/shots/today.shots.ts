import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Today, the owner dashboard (docs/adr/0032 §5) for the QA report: the owner at 390 and 1366, Telugu at 390,
// and the warden at 390 and 1366 (no expense claims). Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-05-daily-ops"; pnpm exec playwright test -c playwright.shots.config.ts today.shots.ts
// Files are named local-fresh-today-<who>-<width>.png (H1: a capture of a fresh local stack); QA_PREFIX overrides.

const outDir = new URL(`../../../docs/qa/${process.env.QA_DIR ?? "today"}/`, import.meta.url);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = "+919000010001"; // Sri Sai Hostels (Ashoka Men's PG has a seeded month in the money book)
const WARDEN = "+919000019998"; // warden of Sri Sai Hostels
const WIDTHS = [390, 1366] as const;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  const w = page.viewportSize()?.width ?? 0;
  const file = new URL(`${PREFIX}${name}-${w}.png`, outDir);
  await page.screenshot({ path: file.pathname.replace(/^\/([A-Z]:)/, "$1"), fullPage: true });
  console.log(`${name}-${w}: ${page.url()}`);
}

async function person(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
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

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

// One login per person (a second code to the same number within a minute is refused).
test("owner Today at 390 and 1366, Telugu at 390", async ({ browser }) => {
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, OWNER);
  await pickAshoka(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.goto(`${WEB_URL}/owner`);
    await shot(page, "today-owner");
  }
  // The Record rent button lands on the Payments record form.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${WEB_URL}/owner`);
  await page.getByRole("link", { name: en("today.recordRent") }).click();
  await page.waitForURL(/\/owner\/payments#record/);
  await shot(page, "today-record-rent");
  await page.goto(`${WEB_URL}/owner`);
  await page.getByRole("link", { name: en("tasks.add") }).click();
  await page.waitForURL(/\/owner\/tasks#new-task/);
  await shot(page, "today-add-task");
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await page.goto(`${WEB_URL}/owner`);
  await shot(page, "today-owner-te");
});

test("warden Today at 390 and 1366", async ({ browser }) => {
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, WARDEN);
  await pickAshoka(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.goto(`${WEB_URL}/owner`);
    await shot(page, "today-warden");
  }
});
