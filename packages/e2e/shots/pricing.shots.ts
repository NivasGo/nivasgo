import { test, type Browser, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Owner pricing screens (docs/adr/0031) at 390 and 1366 for the QA report: admin Plans, Size categories,
// Rules, a rule with What changes, a new rule, Price check, the finance view; owner Plan & billing before
// and after choosing a plan and paying. Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-05-fixes"; pnpm exec playwright test -c playwright.shots.config.ts pricing.shots.ts
// Files are named local-fresh-<screen>-<width>.png (H1: a capture of a fresh local stack); QA_PREFIX overrides.

const outDir = new URL(`../../../docs/qa/${process.env.QA_DIR ?? "pricing"}/`, import.meta.url);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const ADMIN = "+919000019999";
const ADMIN2 = "+919000019995";
const FINANCE = "+919000019993";
const OWNER = "+919000010002"; // Green Nest Living (Hyderabad, Large)
const OWNER_TE = "+919000010004"; // Lotus Living (Hyderabad, Medium)
const WIDTHS = [390, 1366] as const;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  const w = page.viewportSize()?.width ?? 0;
  const file = new URL(`${PREFIX}${name}-${w}.png`, outDir);
  await page.screenshot({ path: file.pathname.replace(/^\/([A-Z]:)/, "$1"), fullPage: true });
  console.log(`${name}-${w}: ${page.url()}`);
}

async function person(browser: Browser, width: number, locale = "en"): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    isMobile: phone,
    hasTouch: phone,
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
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("/_next/"))
      console.log(`HTTP ${r.status()} ${r.url()}`);
  });
  return page;
}

test.describe.configure({ mode: "serial" });

for (const width of process.env.SKIP_BASIC ? [] : WIDTHS) {
  test(`admin pricing at ${width}`, async ({ browser }) => {
    const page = await person(browser, width);
    await loginWithOtp(page, ADMIN_URL, ADMIN);
    await page.waitForURL(/\/dashboard/);
    await page.goto(`${ADMIN_URL}/pricing`);
    await shot(page, "pricing-plans");
    await page.goto(`${ADMIN_URL}/pricing?view=categories`);
    await shot(page, "pricing-categories");
    await page.goto(`${ADMIN_URL}/pricing/rules`);
    await shot(page, "pricing-rules");
    await page.getByRole("link", { name: /Vijayawada: first 3 months/ }).click();
    await page.waitForURL(/\/pricing\/rules\/[0-9a-f-]{36}$/);
    await shot(page, "pricing-rule-active");
    await page.goto(`${ADMIN_URL}/pricing/rules/new`);
    await shot(page, "pricing-rule-new");
    await page.goto(`${ADMIN_URL}/pricing/check?q=Sri+Sai`);
    await page.getByRole("link", { name: "Sri Sai Hostels" }).click();
    await page.getByLabel(en("admin.pr.on")).fill("15/01/2027");
    await page.getByRole("button", { name: en("admin.pr.run") }).click();
    await page.waitForURL(/on=2027-01-15/);
    await shot(page, "pricing-check");
  });
}

test("admin pricing: a draft rule, its What changes, then activate", async ({ browser }) => {
  const page = await person(browser, 1366);
  await loginWithOtp(page, ADMIN_URL, ADMIN2);
  await page.waitForURL(/\/dashboard/);
  await page.goto(`${ADMIN_URL}/pricing/rules/new`);
  await page
    .getByLabel(en("admin.pr.name"))
    .fill(`QA Hyderabad Medium 20% off ${Date.now() % 10000}`);
  await page.getByRole("checkbox", { name: "Hyderabad", exact: true }).check();
  await page.getByRole("checkbox", { name: en("admin.pr.band.medium") }).check();
  await page.locator("select[name=effect]").selectOption("percent_off");
  await page.locator("input[name=value]").fill("20");
  await page
    .locator("textarea[name=note]")
    .fill("QA run: shows What changes for Medium owners in Hyderabad.");
  await page.getByRole("button", { name: en("admin.pr.saveDraft") }).click();
  await page.waitForURL(/\/pricing\/rules\/[0-9a-f-]{36}$/);
  await shot(page, "pricing-rule-draft");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "pricing-rule-draft");
  await page.setViewportSize({ width: 1366, height: 900 });
  const draftId = page.url().split("/").pop();
  await page.goto(`${ADMIN_URL}/pricing/check?draft=${draftId}&q=Sri+Sai`);
  await page.getByRole("link", { name: "Sri Sai Hostels" }).click();
  await page.getByRole("button", { name: en("admin.pr.run") }).click();
  await page.waitForURL(/operator=/);
  await shot(page, "pricing-check-draft");
});

test("finance sees pricing read-only", async ({ browser }) => {
  const page = await person(browser, 1366);
  await loginWithOtp(page, ADMIN_URL, FINANCE);
  await page.waitForURL(/\/dashboard/);
  await page.goto(`${ADMIN_URL}/pricing`);
  await shot(page, "pricing-finance-view");
});

test("owner Plan & billing", async ({ browser }) => {
  const page = await person(browser, 1366);
  await loginWithOtp(page, WEB_URL, OWNER);
  await page.goto(`${WEB_URL}/owner/billing`);
  await shot(page, "billing-before");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "billing-before");
  await page.setViewportSize({ width: 1366, height: 900 });
  // Standard, monthly: an upgrade from Free starts now with a GST invoice due.
  const standard = page.locator("li", {
    has: page.getByRole("button", { name: /Choose Standard/ }),
  });
  await standard.getByRole("button", { name: /Choose Standard/ }).click();
  await page.waitForURL(/done=/);
  await shot(page, "billing-chosen");
  const pay = page.getByRole("button", { name: /^Pay / });
  if (await pay.count()) {
    await pay.first().click();
    await page.waitForURL(/done=paid/);
  }
  await shot(page, "billing-paid");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "billing-paid");
});

test("owner Plan & billing in Telugu at 390", async ({ browser }) => {
  const page = await person(browser, 390, "te");
  await page.context().addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);
  await loginWithOtp(page, WEB_URL, OWNER_TE);
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await page.goto(`${WEB_URL}/owner/billing`);
  await shot(page, "billing-te");
});

// Price check (Srini 2026-12-05, items 5 and 6): a real owner with places in two cities (an area rule needs
// every place inside it) and a hypothetical owner filled in on the form.
for (const width of WIDTHS) {
  test(`admin Price check: two-area owner and hypothetical owner at ${width}`, async ({
    browser,
  }) => {
    const page = await person(browser, width);
    // The second admin: the first one's OTP sends are rate-limited after the screens above.
    await loginWithOtp(page, ADMIN_URL, ADMIN2);
    await page.waitForURL(/\/dashboard/);
    // Krishna Residency Group has places in Vijayawada and Hyderabad.
    await page.goto(`${ADMIN_URL}/pricing/check?q=Krishna`);
    await page.getByRole("link", { name: "Krishna Residency Group" }).click();
    await page.waitForURL(/operator=/);
    await page.locator("select[name=plan]").selectOption("standard");
    await page.getByRole("button", { name: en("admin.pr.run") }).click();
    await page.waitForURL(/plan=standard/);
    await page.getByText(en("admin.pr.skip.not_all_places_in_area")).first().waitFor();
    await shot(page, "pricing-check-two-areas");
    await page.goto(`${ADMIN_URL}/pricing/check`);
    await page.getByRole("link", { name: en("admin.pr.modeHypothetical") }).click();
    await page.waitForURL(/mode=hypothetical/);
    await page.locator("select[name=state]").selectOption("Andhra Pradesh");
    await page.locator("select[name=city]").selectOption("vijayawada");
    await page.locator("select[name=locality]").selectOption({ label: "Benz Circle" });
    await page.locator("select[name=band]").selectOption("small");
    await page.locator("select[name=type]").selectOption("pg");
    await page.getByLabel(en("admin.pr.hypoJoined")).fill("10/01/2027");
    await page.locator("select[name=plan]").selectOption("standard");
    await page.getByLabel(en("admin.pr.on")).fill("01/02/2027");
    await page.getByRole("button", { name: en("admin.pr.run") }).click();
    await page.waitForURL(/joined=2027-01-10/);
    await page.getByText(/Hypothetical owner:/).waitFor();
    await shot(page, "pricing-check-hypothetical");
  });
}
