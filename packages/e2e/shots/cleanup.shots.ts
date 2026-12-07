import { test, type Browser, type Page } from "@playwright/test";
import { MAILPIT_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Demo cleanup (Srini, 2026-12-07) at 360/390/1366: an email subject that used to keep "{number}" (Mailpit),
// the Telugu password bar on Today, and owner Add property (form; plan-limit prompt; Telugu).
// Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-07-cleanup"; $env:SHOT_PART = "mail-before"   # or "after"
//   pnpm exec playwright test -c playwright.shots.config.ts cleanup.shots.ts
// Files are named local-fresh-<screen>-<width>.png (H1: a capture of a fresh local stack).

const outDir = new URL(`../../../docs/qa/${process.env.QA_DIR ?? "cleanup"}/`, import.meta.url);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const PART = process.env.SHOT_PART ?? "after";
const OWNER_NOTICE = "+919000010001"; // Sri Sai Hostels: Free, 30 days' notice running, so additions still allowed
const OWNER_PAID = "+919000010002"; // Green Nest Living: put on a paid plan for this run (see the report)
const OWNER_BLOCKED = "+919000010006"; // Scholar Residences: Free, notice over: no more properties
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
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("/_next/"))
      console.log(`HTTP ${r.status()} ${r.url()}`);
  });
  return page;
}

async function width(page: Page, w: number): Promise<void> {
  await page.setViewportSize({ width: w, height: w < 600 ? 844 : 900 });
}

async function te(page: Page): Promise<void> {
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
}

/** The newest Mailpit message whose subject starts with "NivasGo: Bill", opened in Mailpit's own viewer. */
async function billEmail(page: Page, name: string): Promise<void> {
  const res = await page.request.get(
    `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent('subject:"Bill"')}&limit=1`,
  );
  const id = ((await res.json()) as { messages: { ID: string }[] }).messages[0]?.ID;
  if (!id) throw new Error("no bill email in Mailpit");
  await width(page, 1366);
  await page.goto(`${MAILPIT_URL}/view/${id}`);
  await page.waitForTimeout(1000);
  await shot(page, name);
}

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

test("email subject (Mailpit)", async ({ browser }) => {
  const page = await person(browser);
  await billEmail(page, PART === "mail-before" ? "email-subject-before" : "email-subject-after");
});

test("Telugu password bar on Today (360, 390) and English at 1366", async ({ browser }) => {
  test.skip(PART !== "after");
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, OWNER_NOTICE);
  await width(page, 1366);
  await page.goto(`${WEB_URL}/owner`);
  await shot(page, "password-bar");
  await te(page);
  for (const w of [360, 390]) {
    await width(page, w);
    await page.goto(`${WEB_URL}/owner`);
    await shot(page, "password-bar-te");
  }
});

test("Add property: form for an owner with room on the plan, then Rooms & rent", async ({
  browser,
}) => {
  test.skip(PART !== "after");
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, OWNER_PAID);
  for (const w of WIDTHS) {
    await width(page, w);
    await page.goto(`${WEB_URL}/owner`);
    await page.getByLabel(en("oc.switchProperty")).selectOption("__add__");
    await page.waitForURL(/\/owner\/properties\/new/);
    await shot(page, "add-property");
  }
  await width(page, 390);
  await te(page);
  await page.goto(`${WEB_URL}/owner/properties/new`);
  await shot(page, "add-property-te");
  await useEnglish(page.context());
  await width(page, 1366);
  await page.goto(`${WEB_URL}/owner/properties/new`);
  await page.getByLabel(en("oc.le.name")).fill("Green Nest Annexe");
  await page.getByLabel(en("oc.le.address")).fill("Plot 12, Road 3, near the bus stop");
  await page.getByRole("button", { name: en("oc.addProperty.submit") }).click();
  await page.waitForURL(/\/owner\/rooms/);
  await shot(page, "add-property-done");
});

test("Add property: plan-limit prompt for an owner on Free at its limit", async ({ browser }) => {
  test.skip(PART !== "after");
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, OWNER_BLOCKED);
  for (const w of WIDTHS) {
    await width(page, w);
    await page.goto(`${WEB_URL}/owner/properties/new`);
    await shot(page, "add-property-limit");
  }
  await width(page, 390);
  await te(page);
  await page.goto(`${WEB_URL}/owner/properties/new`);
  await shot(page, "add-property-limit-te");
});
