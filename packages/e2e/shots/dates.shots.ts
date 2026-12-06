import { test, type Browser, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Follow-up 9 (2026-12-06): dates are typed and shown as DD/MM/YYYY (en-IN) on every form, whatever the browser's
// language. Owner: New task (due date), the money book's date range, Add expense (date), an impossible date's
// error; Telugu at 390; admin Price check. Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-06-followups"; pnpm exec playwright test -c playwright.shots.config.ts dates.shots.ts
// Files are named local-fresh-<screen>-<width>.png (H1: a capture of a fresh local stack).

const outDir = new URL(
  `../../../docs/qa/${process.env.QA_DIR ?? "2026-12-06-followups"}/`,
  import.meta.url,
);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = process.env.SHOT_OWNER ?? "+919000010001"; // Sri Sai Hostels (OTP sends are rate-limited per number)
const ADMIN = "+919000019999";
const WIDTHS = [390, 1366] as const;

async function shot(page: Page, name: string, fullPage = true): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  const w = page.viewportSize()?.width ?? 0;
  const file = new URL(`${PREFIX}${name}-${w}.png`, outDir);
  await page.screenshot({ path: file.pathname.replace(/^\/([A-Z]:)/, "$1"), fullPage });
  console.log(`${name}-${w}: ${page.url()}`);
}

async function person(browser: Browser, width: number, locale = "en"): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    isMobile: phone,
    hasTouch: phone,
    // A US browser: the fields must still read DD/MM/YYYY.
    locale: "en-US",
  });
  await useEnglish(context);
  if (locale !== "en") {
    await context.addCookies(
      [WEB_URL, ADMIN_URL].map((url) => ({ name: "nivasgo-locale", value: locale, url })),
    );
  }
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error")
      console.log(`console error on ${page.url()}: ${m.text().slice(0, 200)}`);
  });
  return page;
}

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

test("owner date fields at 390 and 1366, an impossible date, Telugu at 390", async ({
  browser,
}) => {
  const page = await person(browser, 1366);
  await loginWithOtp(page, WEB_URL, OWNER);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    // New task: the due date defaults to today as DD/MM/YYYY; type another one.
    await page.goto(`${WEB_URL}/owner/tasks`);
    const due = page.locator("#new-task").getByLabel(en("tasks.field.due"));
    console.log(`  tasks due (${width}): "${await due.inputValue()}"`);
    await due.fill("15/01/2027");
    await due.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(page, "dates-task-new", false);
    // The money book's own date range.
    await page.goto(`${WEB_URL}/owner/book?period=range&from=2026-11-01&to=2026-11-30`);
    console.log(
      `  book range (${width}): "${await page.getByRole("textbox", { name: en("book.from"), exact: true }).inputValue()}" – "${await page.getByRole("textbox", { name: en("book.to"), exact: true }).inputValue()}"`,
    );
    await page
      .getByRole("textbox", { name: en("book.from"), exact: true })
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(page, "dates-book-range", false);
    // Add expense: the entry date; an impossible date says why.
    await page.goto(`${WEB_URL}/owner/book/add`);
    const date = page.getByLabel(en("book.form.date"));
    await date.fill("31/02/2026");
    await date.blur();
    await date.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(page, "dates-book-add-invalid", false);
  }
  // Telugu at 390.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await page.goto(`${WEB_URL}/owner/tasks`);
  await page
    .locator("#new-task")
    .getByRole("textbox")
    .nth(1)
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shot(page, "dates-task-new-te", false);
  await page.goto(`${WEB_URL}/owner/book/add`);
  const te = page.locator('input[placeholder="DD/MM/YYYY"]').first();
  await te.fill("12/13/2026");
  await te.blur();
  await te.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shot(page, "dates-book-add-invalid-te", false);
});

for (const width of WIDTHS) {
  test(`admin Price check date at ${width}`, async ({ browser }) => {
    const page = await person(browser, width);
    await loginWithOtp(page, ADMIN_URL, ADMIN);
    await page.waitForURL(/\/dashboard/);
    await page.goto(`${ADMIN_URL}/pricing/check?q=Krishna`);
    await page.getByRole("link", { name: "Krishna Residency Group" }).click();
    await page.waitForURL(/operator=/);
    await page.getByLabel(en("admin.pr.on")).fill("01/02/2027");
    await page.getByRole("button", { name: en("admin.pr.run") }).click();
    await page.waitForURL(/on=2027-02-01/);
    console.log(
      `  price check on (${width}): "${await page.getByLabel(en("admin.pr.on")).inputValue()}"`,
    );
    await shot(page, "dates-admin-price-check");
  });
}
