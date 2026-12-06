import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Tasks screens (docs/adr/0032 §3) at 390 and 1366 for the QA report: the owner's Today, Upcoming and Done at
// Ashoka Men's PG, adding a task, the Telugu Today at 390, and the warden's view. Not a test: someone looks at
// every screenshot.
//   $env:QA_DIR = "2026-12-05-daily-ops"; pnpm exec playwright test -c playwright.shots.config.ts tasks.shots.ts
// Files are named local-fresh-<screen>-<width>.png (H1: a capture of a fresh local stack); QA_PREFIX overrides.

const outDir = new URL(`../../../docs/qa/${process.env.QA_DIR ?? "tasks"}/`, import.meta.url);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = "+919000010001"; // Sri Sai Hostels (Ashoka Men's PG is theirs)
const WARDEN = "+919000019998";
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

/** Work on one property, Ashoka Men's PG by default (the property switcher remembers it in a cookie). */
async function ashoka(page: Page, name = "Ashoka"): Promise<void> {
  await page.goto(`${WEB_URL}/owner/tasks`);
  const select = page.locator("nav select").first();
  const value = await select.locator("option", { hasText: name }).getAttribute("value");
  if (value) {
    await page.context().addCookies([{ name: "nivasgo-owner-p", value, url: WEB_URL }]);
  }
  await page.goto(`${WEB_URL}/owner/tasks`);
}

test.describe.configure({ mode: "serial" });

for (const width of WIDTHS) {
  test(`owner tasks at ${width}`, async ({ browser }) => {
    const page = await person(browser, width);
    await loginWithOtp(page, WEB_URL, OWNER);
    await ashoka(page);
    await shot(page, "tasks-today");
    await page.goto(`${WEB_URL}/owner/tasks?view=upcoming`);
    await shot(page, "tasks-upcoming");
    await page.goto(`${WEB_URL}/owner/tasks?view=done`);
    await shot(page, "tasks-done");
    // Tasks made by NivasGo (worker): a resident on notice and police verification pending.
    await ashoka(page, "Sri Sai Ladies");
    await shot(page, "tasks-system");
    if (width === 390) {
      // Telugu (same session: one login per person keeps under the code limits).
      await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
      await page.reload();
      await shot(page, "tasks-system-te");
      await ashoka(page);
      await shot(page, "tasks-today-te");
    }
  });
}

test("owner adds a task, changes it and marks one done", async ({ browser }) => {
  const page = await person(browser, 1366);
  await loginWithOtp(page, WEB_URL, OWNER);
  await ashoka(page);
  await page.getByLabel(en("tasks.field.title")).fill("Replace the tube light in room 104");
  await page
    .locator("#new-task select[name=assignee_id]")
    .selectOption({ label: "Demo Warden · Warden" });
  await page.locator("#new-task select[name=repeat]").selectOption("weekly");
  await page.getByRole("button", { name: en("tasks.save") }).click();
  await page.waitForURL(/saved=created/);
  await shot(page, "tasks-added");
  await page.getByText(en("tasks.change")).first().click();
  await shot(page, "tasks-change-open");
  await page
    .getByRole("button", { name: en("tasks.markDone") })
    .first()
    .click();
  await page.waitForURL(/saved=done/);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "tasks-marked-done");
});

for (const width of WIDTHS) {
  test(`warden tasks at ${width}`, async ({ browser }) => {
    const page = await person(browser, width);
    await loginWithOtp(page, WEB_URL, WARDEN);
    await ashoka(page);
    await shot(page, "tasks-warden");
  });
}
