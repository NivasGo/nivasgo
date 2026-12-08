import { execFileSync } from "node:child_process";
import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Daily-ops follow-ups (2026-12-08) at 390 and 1366, Telugu at 390, for the QA report: expense claims for this
// property and all properties with the receipt thumbnail; a staff member's "Post salary as a bill each month" and the
// salary bill it posts in Bills to pay; the staff login's screens (Bed map, Tasks, Complaints) at 390.
// Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-08-daily-ops-followups"; pnpm exec playwright test -c playwright.shots.config.ts daily-ops-followups.shots.ts
// Files are named local-fresh-<screen>-<width>.png (H1: a capture of a fresh local stack); QA_PREFIX overrides.
// The worker posts bills on its own schedule; to see the salary bill at once this runs its bills pass in the local
// stack's worker container (LOCAL_WORKER, default nivasgo-local-worker-1).

const outDir = new URL(`../../../docs/qa/${process.env.QA_DIR ?? "daily-ops"}/`, import.meta.url);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = "+919000010001"; // Ramesh K., Sri Sai Hostels (Ashoka Men's PG has the seeded month)
const STAFF = "+919000019992"; // Ramu, staff login at Sri Sai Hostels (cleaner at Ashoka Men's PG)
const WORKER = process.env.LOCAL_WORKER ?? "nivasgo-local-worker-1";
const WIDTHS = [390, 1366] as const;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(400);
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

async function openPerson(page: Page, name: string): Promise<void> {
  await page.goto(`${WEB_URL}/owner/staff`);
  const link = page.locator('a[href^="/owner/staff/"]', { hasText: name }).first();
  await link.waitFor({ timeout: 30_000 });
  await page.goto(`${WEB_URL}${await link.getAttribute("href")}`);
}

/** The worker's bills pass, now (it runs hourly on its own). */
function postBillsNow(): void {
  execFileSync(
    "docker",
    [
      "exec",
      WORKER,
      "python",
      "-c",
      "import psycopg; from psycopg.rows import dict_row; from app import book; from app.config import settings\n" +
        "with psycopg.connect(settings.database_url, row_factory=dict_row) as c: print(book.post_bills(c, book.today_ist()))",
    ],
    { stdio: "inherit", timeout: 60_000 },
  );
}

test.describe.configure({ mode: "serial" });
test.setTimeout(400_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

test("owner: claims across properties with receipts, salary posting and its bill", async ({
  browser,
}) => {
  const page = await person(browser, 1366);
  await loginWithOtp(page, WEB_URL, OWNER);
  await pickAshoka(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.goto(`${WEB_URL}/owner/book/claims`);
    await page.locator('[data-testid^="claim-receipt-"] img').first().waitFor();
    await shot(page, "claims-receipt");
    await page.goto(`${WEB_URL}/owner/book/claims?all=1&status=all`);
    await shot(page, "claims-all");
  }
  // The receipt itself, as the thumbnail opens it (a private, ≤ 5-minute link).
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${WEB_URL}/owner/book/claims`);
  const href = await page.locator('[data-testid^="claim-receipt-"]').first().getAttribute("href");
  await page.goto(`${WEB_URL}${href}`);
  await shot(page, "claims-receipt-open");

  // Venkatesh (security): turn on "Post salary as a bill each month" for today's day of the month.
  const today = Number(
    new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric" }).format(
      new Date(),
    ),
  );
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await openPerson(page, "Venkatesh");
    await page.locator("#posting").scrollIntoViewIfNeeded();
    await shot(page, "staff-posting-off");
  }
  await page.locator("[data-testid=posting-day]").selectOption(String(today));
  await page.locator("[data-testid=posting-on]").click();
  await page.waitForURL(/done=posting_on/);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.reload();
    await shot(page, "staff-posting-on");
  }
  postBillsNow();
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.goto(`${WEB_URL}/owner/book/bills`);
    await page.getByText(en("book.bills.salaryNote", { name: "Venkatesh" })).waitFor();
    await shot(page, "bills-salary");
  }
  // Mark it paid: Venkatesh's salary entry, today.
  await page.setViewportSize({ width: 1366, height: 900 });
  const bill = page.locator("li", { hasText: "Venkatesh" }).first();
  await bill.getByRole("button", { name: en("book.bills.markPaid") }).click();
  await page.waitForURL(/done=paid/);
  await shot(page, "bills-salary-paid");
  await openPerson(page, "Venkatesh");
  await shot(page, "staff-posting-paid");

  // Telugu at 390.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await page.goto(`${WEB_URL}/owner/book/claims?all=1&status=all`);
  await shot(page, "claims-all-te");
  await openPerson(page, "Venkatesh");
  await page.locator("#posting").scrollIntoViewIfNeeded();
  await shot(page, "staff-posting-te");
});

test("staff login: bed map, tasks and complaints at 390 (first names and rooms only)", async ({
  browser,
}) => {
  const page = await person(browser, 390);
  await loginWithOtp(page, WEB_URL, STAFF);
  for (const [path, name] of [
    ["/owner", "staff-today"],
    ["/owner/beds", "staff-beds"],
    ["/owner/tasks", "staff-tasks"],
    ["/owner/complaints", "staff-complaints"],
  ] as const) {
    await page.goto(`${WEB_URL}${path}`);
    await shot(page, name);
  }
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await page.goto(`${WEB_URL}/owner/tasks`);
  await shot(page, "staff-tasks-te");
});
