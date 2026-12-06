import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Money book integrity (blocker, 2026-12-06): the book's rows with "Cash in hand after", Cash & bank (book says,
// cash counts) and the warning on a cash expense that would take cash below ₹0, at 390 and 1366; the warning in
// Telugu at 390. Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-06-followups"; pnpm exec playwright test -c playwright.shots.config.ts book-balances.shots.ts
// Files are named local-fresh-book-<screen>-<width>.png (H1: a capture of a fresh local stack).

const outDir = new URL(
  `../../../docs/qa/${process.env.QA_DIR ?? "2026-12-06-followups"}/`,
  import.meta.url,
);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = process.env.SHOT_OWNER ?? "+919000010001"; // Sri Sai Hostels: Ashoka Men's PG
const WIDTHS = [390, 1366] as const;

async function shot(page: Page, name: string, fullPage = true): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  const w = page.viewportSize()?.width ?? 0;
  const file = new URL(`${PREFIX}${name}-${w}.png`, outDir);
  await page.screenshot({ path: file.pathname.replace(/^\/([A-Z]:)/, "$1"), fullPage });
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
  return page;
}

/** Add expense: ₹5,00,000 of groceries in cash, more than the drawer holds; the form asks first. */
async function overspend(page: Page): Promise<void> {
  await page.goto(`${WEB_URL}/owner/book/add`);
  const prop = page.locator("select[name=property_id]");
  if (await prop.count()) {
    const value = await prop
      .locator("option", { hasText: "Ashoka Men's PG" })
      .getAttribute("value");
    await prop.selectOption(value ?? "");
  }
  await page.locator("input[name=amount]").fill("5,00,000");
  await page.locator("input[name=method][value=cash]").check();
  await page.locator("form:has(input[name=amount]) button[type=submit]").click();
  const alert = page.getByRole("alert").filter({ hasText: "₹" });
  await alert.waitFor();
  console.log(`  warning: "${await alert.locator("p").innerText()}"`);
  await alert.evaluate((el) => el.scrollIntoView({ block: "center" }));
}

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

test("book rows, Cash & bank and the below-₹0 warning at 390 and 1366; Telugu at 390", async ({
  browser,
}) => {
  const page = await person(browser, 1366);
  await loginWithOtp(page, WEB_URL, OWNER);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.goto(`${WEB_URL}/owner/book`);
    await shot(page, "book-rows");
    await page.goto(`${WEB_URL}/owner/book/cash`);
    await shot(page, "book-cash");
    await overspend(page);
    await shot(page, "book-warning", false);
    // "Paid by UPI / bank": the method switches and the warning goes.
    await page.getByRole("button", { name: en("book.cashNegative.useUpi") }).click();
    console.log(
      `  after switch: upi checked = ${await page.locator("input[name=method][value=upi]").isChecked()}`,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await overspend(page);
  await shot(page, "book-warning-te", false);
  // The amount is still there, so "Save anyway" sends the same entry: saved on purpose, cash shows below ₹0.
  console.log(`  amount kept: "${await page.locator("input[name=amount]").inputValue()}"`);
  await page.locator("form:has(input[name=amount]) [role=alert] button").nth(1).click();
  await page.waitForURL(/done=saved/);
  await shot(page, "book-saved-anyway-te", false);
});
