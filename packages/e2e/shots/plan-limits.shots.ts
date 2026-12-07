import { test, type Browser, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Plan limits (docs/adr/0031 §11) at 390 and 1366 for the QA report: the over-limit banner on Today and Plan &
// billing (a notice running: Sri Sai Hostels; Telugu at 390), a refused "add room" and "add warden" with See
// plans (Scholar Residences, notice over), the warden's refused "add bed", and the admin Size categories.
// Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-06-plan-limits"; pnpm exec playwright test -c playwright.shots.config.ts plan-limits.shots.ts
// Files are named local-fresh-<screen>-<width>.png (H1: a capture of a fresh local stack); QA_PREFIX overrides.

const outDir = new URL(`../../../docs/qa/${process.env.QA_DIR ?? "plan-limits"}/`, import.meta.url);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER_NOTICE = "+919000010001"; // Sri Sai Hostels: Free, over, 30 days' notice started today (seed)
const OWNER_BLOCKED = "+919000010006"; // Scholar Residences: Free, over, notice ended 10 days ago (seed)
const WARDEN_BLOCKED = "+919000019991"; // Demo Warden 2, of Scholar Residences
const ADMIN = "+919000019999";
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

async function width(page: Page, w: number): Promise<void> {
  await page.setViewportSize({ width: w, height: w < 600 ? 844 : 900 });
}

/** Adds a 1-bed room on /owner/rooms (refused beyond the plan), then looks at the reason by the form. */
async function addRoom(page: Page, label: string): Promise<void> {
  await page.goto(`${WEB_URL}/owner/rooms`);
  const form = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: en("oc.rooms.add") }) });
  await form.getByLabel(en("oc.rooms.label")).fill(label);
  await form.getByLabel(en("oc.rooms.sharing")).selectOption("1");
  await form.getByLabel(en("oc.rooms.rent")).fill("6000");
  await form.getByRole("button", { name: en("oc.rooms.add") }).click();
  await form.getByRole("alert").waitFor();
  await form.getByRole("alert").scrollIntoViewIfNeeded();
}

/** Opens the one-line plan-limit warning (a <details>) to show the lines and Upgrade. */
async function openWarning(page: Page): Promise<void> {
  await page.locator("details summary").first().click();
  await page.locator("details[open]").first().waitFor();
}

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

test("owner with a notice running: banner on Today and Plan & billing, Telugu at 390", async ({
  browser,
}) => {
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, OWNER_NOTICE);
  for (const w of [360, ...WIDTHS]) {
    await width(page, w);
    await page.goto(`${WEB_URL}/owner`);
    await shot(page, "today-banner");
    if (w === 360) continue;
    await openWarning(page);
    await shot(page, "today-banner-open");
    await page.goto(`${WEB_URL}/owner/billing`);
    await shot(page, "billing-banner");
  }
  await width(page, 390);
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await page.goto(`${WEB_URL}/owner`);
  await shot(page, "today-banner-te");
  await openWarning(page);
  await shot(page, "today-banner-open-te");
  await width(page, 360);
  await page.goto(`${WEB_URL}/owner`);
  await shot(page, "today-banner-te");
  await width(page, 390);
  await page.goto(`${WEB_URL}/owner/billing`);
  await shot(page, "billing-banner-te");
});

test("owner past the notice: add room and add warden are refused with See plans", async ({
  browser,
}) => {
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, OWNER_BLOCKED);
  for (const w of WIDTHS) {
    await width(page, w);
    await page.goto(`${WEB_URL}/owner`);
    await shot(page, "today-blocked");
    await addRoom(page, `L${w}`);
    await shot(page, "add-room-refused");
    await page.goto(`${WEB_URL}/owner/team`);
    await page.getByLabel(en("login.phone")).fill(`90000${String(w).padStart(5, "0")}`);
    await page.getByRole("button", { name: en("oc.team.add") }).click();
    await page.getByRole("alert").waitFor();
    await shot(page, "add-team-refused");
  }
  await width(page, 390);
  await page.getByRole("link", { name: en("plan.limit.seePlans") }).click();
  await page.waitForURL(/\/owner\/billing/);
  await shot(page, "see-plans");
});

test("warden past the notice: add bed is refused, ask the owner", async ({ browser }) => {
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, WARDEN_BLOCKED);
  for (const w of WIDTHS) {
    await width(page, w);
    await page.goto(`${WEB_URL}/owner/rooms`);
    await page
      .getByRole("button", { name: en("oc.rooms.addBed") })
      .first()
      .click();
    await page.getByRole("alert").first().waitFor();
    await page.getByRole("alert").first().scrollIntoViewIfNeeded();
    await shot(page, "warden-add-bed-refused");
  }
});

test("admin Size categories: over a plan limit since", async ({ browser }) => {
  const page = await person(browser);
  await loginWithOtp(page, ADMIN_URL, ADMIN);
  await page.waitForURL(/\/dashboard/);
  for (const w of WIDTHS) {
    await width(page, w);
    await page.goto(`${ADMIN_URL}/pricing?view=categories`);
    await shot(page, "admin-categories");
  }
});
