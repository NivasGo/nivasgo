import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Follow-ups 8, 3, 5, 7, 10 (2026-12-06) at 390 and 1366: deposits from the seed (Residents, Deposits), a staff
// member linked to an app login (Staff), Undo Mark done (Tasks), the staff demo login (Ramu: Tasks, Complaints)
// and the account buttons. Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-06-followups"; pnpm exec playwright test -c playwright.shots.config.ts followups-b.shots.ts
// Files are named local-fresh-<screen>-<width>.png (H1: a capture of a fresh local stack).

const outDir = new URL(
  `../../../docs/qa/${process.env.QA_DIR ?? "2026-12-06-followups"}/`,
  import.meta.url,
);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = process.env.SHOT_OWNER ?? "+919000010001"; // Sri Sai Hostels: Ashoka Men's PG
const STAFF = "+919000019992"; // Ramu, cleaner at Ashoka Men's PG
const WIDTHS = [390, 1366] as const;

async function shot(page: Page, name: string, fullPage = true): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  const w = page.viewportSize()?.width ?? 0;
  const file = new URL(`${PREFIX}${name}-${w}.png`, outDir);
  await page.screenshot({ path: file.pathname.replace(/^\/([A-Z]:)/, "$1"), fullPage });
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
  return page;
}

async function size(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
}

test.describe.configure({ mode: "serial" });
test.setTimeout(400_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

test("owner: deposits, staff login link, Undo Mark done, account", async ({ browser }) => {
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, OWNER);
  // Undo Mark done: finish the first open task, then the Done view offers Undo.
  await page.goto(`${WEB_URL}/owner/tasks`);
  await page
    .getByRole("button", { name: en("tasks.markDone") })
    .first()
    .click();
  await page.waitForURL(/done/);
  for (const width of WIDTHS) {
    await size(page, width);
    await page.goto(`${WEB_URL}/owner/book/deposits?all=1`);
    await shot(page, "followups-deposits");
    await page.goto(`${WEB_URL}/owner/residents`);
    await shot(page, "followups-residents");
    await page.goto(`${WEB_URL}/owner/staff`);
    await shot(page, "followups-staff");
    const ramu = page.locator('a[href^="/owner/staff/"]', { hasText: "Ramu" }).first();
    await page.goto(`${WEB_URL}${await ramu.getAttribute("href")}`);
    await shot(page, "followups-staff-ramu");
    await page.goto(`${WEB_URL}/owner/tasks?view=done`);
    console.log(
      `  undo buttons (${width}): ${await page.getByRole("button", { name: en("tasks.reopen") }).count()}`,
    );
    await shot(page, "followups-tasks-undo");
    await page.goto(`${WEB_URL}/owner/account`);
    await shot(page, "followups-account");
  }
  // Undo: the task is open again.
  await size(page, 1366);
  await page.goto(`${WEB_URL}/owner/tasks?view=done`);
  await page
    .getByRole("button", { name: en("tasks.reopen") })
    .first()
    .click();
  await page.waitForURL(/reopened/);
  await shot(page, "followups-tasks-reopened");
});

test("staff demo login (Ramu): Today, Tasks, Complaints", async ({ browser }) => {
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, STAFF);
  for (const width of WIDTHS) {
    await size(page, width);
    await page.goto(`${WEB_URL}/owner`);
    await shot(page, "followups-staff-login-today");
    await page.goto(`${WEB_URL}/owner/tasks`);
    await shot(page, "followups-staff-login-tasks");
    await page.goto(`${WEB_URL}/owner/complaints`);
    await shot(page, "followups-staff-login-complaints");
  }
});
