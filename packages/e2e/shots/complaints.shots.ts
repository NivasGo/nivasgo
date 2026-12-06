import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Complaints screens (docs/adr/0032 §4) at 390 and 1366 for the QA report: the owner's open and resolved lists,
// one complaint with its timeline, assign and repair cost, the dashboard card, Telugu at 390; the resident's
// list, raising one and the resolved one with Reopen. Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-05-daily-ops"; $env:RESIDENT_PHONE = "<Demo Resident from the seed output>"
//   pnpm exec playwright test -c playwright.shots.config.ts complaints.shots.ts
// Files are named local-fresh-<screen>-<width>.png (H1: a capture of a fresh local stack); QA_PREFIX overrides.

const outDir = new URL(`../../../docs/qa/${process.env.QA_DIR ?? "tasks"}/`, import.meta.url);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = "+919000010001"; // Sri Sai Hostels (Ashoka Men's PG is theirs)
const RESIDENT = process.env.RESIDENT_PHONE ?? "";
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
  await page.goto(`${WEB_URL}/owner/complaints`);
  const select = page.locator("nav select").first();
  const value = await select.locator("option", { hasText: name }).getAttribute("value");
  if (value) {
    await page.context().addCookies([{ name: "nivasgo-owner-p", value, url: WEB_URL }]);
  }
  await page.goto(`${WEB_URL}/owner/complaints`);
}

test.describe.configure({ mode: "serial" });

for (const width of WIDTHS) {
  test(`owner complaints at ${width}`, async ({ browser }) => {
    const page = await person(browser, width);
    await loginWithOtp(page, WEB_URL, OWNER);
    await ashoka(page);
    await shot(page, "complaints-open");
    await page.goto(`${WEB_URL}/owner/complaints?state=done`);
    await shot(page, "complaints-done");
    await page.goto(`${WEB_URL}/owner/complaints`);
    await page.locator("main ul a").first().click();
    await page.waitForURL(/\/owner\/complaints\/[0-9a-f-]{36}/);
    await shot(page, "complaint-detail");
    if (width === 1366) {
      await page.getByLabel(en("book.form.amount")).fill("450");
      await page.getByLabel(en("cp.cost.vendor")).fill("Ravi Plumbing");
      await page.getByRole("button", { name: en("cp.cost.save") }).click();
      await page.waitForURL(/saved=cost/);
      await shot(page, "complaint-cost-saved");
      await page
        .locator("form", { hasText: en("cp.markResolved") })
        .getByLabel(en("cp.note"))
        .fill("The router was replaced; Wi-Fi is steady now.");
      await page.getByRole("button", { name: en("cp.markResolved") }).click();
      await page.waitForURL(/saved=updated/);
      await shot(page, "complaint-resolved");
    }
    await page.goto(`${WEB_URL}/owner`);
    await shot(page, "complaints-dashboard");
    if (width === 390) {
      await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
      await page.goto(`${WEB_URL}/owner/complaints`);
      await shot(page, "complaints-open-te");
      await page.locator("main ul a").first().click();
      await page.waitForURL(/\/owner\/complaints\/[0-9a-f-]{36}/);
      await shot(page, "complaint-detail-te");
    }
  });
}

for (const width of WIDTHS) {
  test(`resident complaints at ${width}`, async ({ browser }) => {
    test.skip(!RESIDENT, "set RESIDENT_PHONE");
    const page = await person(browser, width);
    await loginWithOtp(page, WEB_URL, RESIDENT);
    await page.goto(`${WEB_URL}/complaints`);
    await shot(page, "resident-complaints");
    if (width === 390) {
      await page.getByRole("button", { name: en("cp.cat.electricity") }).click();
      await page
        .getByLabel(en("cp.description"))
        .fill("The fan regulator in my room is broken; the fan runs only at full speed.");
      await page.getByRole("button", { name: en("cp.send") }).click();
      await page.waitForURL(/sent=1/);
      await shot(page, "resident-complaint-sent");
    }
    // The resolved one: the timeline and Reopen.
    await page.goto(`${WEB_URL}/complaints`);
    await page
      .locator("main ul a", { hasText: en("cp.status.resolved") })
      .first()
      .click();
    await page.waitForURL(/\/complaints\/[0-9a-f-]{36}/);
    await shot(page, "resident-complaint-resolved");
    if (width === 390) {
      await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
      await page.reload();
      await shot(page, "resident-complaint-resolved-te");
    }
  });
}
