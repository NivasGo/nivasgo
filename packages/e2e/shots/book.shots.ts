import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Income & expenses (the money book, docs/adr/0032 §1) at 390 and 1366 for the QA report: the book for one
// property and all properties, Add expense / Add income, an entry and its reversal, Deposits held, Cash & bank
// with the cash count, Bills to pay, Categories, Reports; the warden's view; the book in Telugu at 390.
// Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-05-daily-ops"; pnpm exec playwright test -c playwright.shots.config.ts book.shots.ts
// Files are named local-fresh-<screen>-<width>.png (H1: a capture of a fresh local stack); QA_PREFIX overrides.

const outDir = new URL(`../../../docs/qa/${process.env.QA_DIR ?? "book"}/`, import.meta.url);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = "+919000010001"; // Sri Sai Hostels (Ashoka Men's PG has a seeded month)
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

/** Opens the newest book entry of the list (its href, so a slow client-side navigation can't hang the run). */
async function openFirstEntry(page: Page): Promise<void> {
  const link = page.locator('a[href^="/owner/book/entries/"]').first();
  await link.waitFor({ timeout: 30_000 });
  const href = await link.getAttribute("href");
  await page.goto(`${WEB_URL}${href}`);
}

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

// One owner login for every screen (a second code to the same number within a minute is refused).
test("owner income & expenses at 390 and 1366, a reversal, Telugu at 390", async ({ browser }) => {
  const page = await person(browser, 1366);
  await loginWithOtp(page, WEB_URL, OWNER);
  await pickAshoka(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    for (const [name, path] of [
      ["book", "/owner/book"],
      ["book-all", "/owner/book?all=1"],
      ["book-add-expense", "/owner/book/add"],
      ["book-add-income", "/owner/book/add?direction=in"],
      ["book-deposits", "/owner/book/deposits?period=last"],
      ["book-cash", "/owner/book/cash"],
      ["book-bills", "/owner/book/bills"],
      ["book-categories", "/owner/book/categories"],
      ["book-reports", "/owner/book/reports"],
      ["book-reports-all-last", "/owner/book/reports?all=1&period=last"],
    ] as const) {
      await page.goto(`${WEB_URL}${path}`);
      await shot(page, name);
    }
    await page.goto(`${WEB_URL}/owner/book`);
    await openFirstEntry(page);
    await shot(page, "book-entry");
  }

  // Add an expense, then reverse it with a reason.
  await page.goto(`${WEB_URL}/owner/book/add`);
  await page.getByLabel(en("book.form.amount")).fill("1,250");
  await page.locator("select[name=category_id]").selectOption({ label: en("book.cat.repairs") });
  await page.getByLabel(en("book.form.paidTo")).fill("Ravi Plumbing");
  await page.getByRole("button", { name: en("book.form.saveExpense") }).click();
  await page.waitForURL(/done=saved/);
  await shot(page, "book-saved");
  // The entry just saved (its MB- reference is in the confirmation).
  const ref = new URL(page.url()).searchParams.get("ref") ?? "";
  const saved = page.locator('a[href^="/owner/book/entries/"]', { hasText: ref }).first();
  await page.goto(`${WEB_URL}${await saved.getAttribute("href")}`);
  await page.getByLabel(en("book.reverse.reason")).fill("Entered twice by mistake");
  await page.getByRole("button", { name: en("book.reverse.button") }).click();
  await page.waitForURL(/done=reversed/);
  await shot(page, "book-entry-reversed");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "book-entry-reversed");

  // Telugu at 390.
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await page.goto(`${WEB_URL}/owner/book`);
  await shot(page, "book-te");
  await page.goto(`${WEB_URL}/owner/book/cash`);
  await shot(page, "book-cash-te");
  await page.goto(`${WEB_URL}/owner/book/bills`);
  await shot(page, "book-bills-te");
});

test("warden income & expenses at 390", async ({ browser }) => {
  const page = await person(browser, 390);
  await loginWithOtp(page, WEB_URL, WARDEN);
  await pickAshoka(page);
  await page.goto(`${WEB_URL}/owner/book`);
  await shot(page, "book-warden");
});
