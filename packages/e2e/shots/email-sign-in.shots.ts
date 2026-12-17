import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL, emailFromMailpit, randomPhone } from "../stack";
import { demoPassword } from "../tests/helpers";

// Email sign-in (docs/adr/0036), against the local stack built from this branch (`pnpm local:up`): log in, sign
// up (tenant, owner), "Check your email", the verify page, the verify banner, forgot password, a guest's request
// waiting for its link and the confirm page, and the admin login. 390 px, English and Telugu.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts email-sign-in.shots.ts

const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-17-email-sign-in/", import.meta.url),
);
const PG = "Sri Sai Ladies Hostel";
const LANGS = ["en", "te"] as const;
type Lang = (typeof LANGS)[number];

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

async function shot(page: Page, name: string, lang: Lang): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(400);
  mkdirSync(outDir, { recursive: true });
  const file = `local-fresh-${lang}-${name}-390.png`;
  await page.screenshot({ path: `${outDir}${file}`, fullPage: true });
  console.log(file);
}

async function pageIn(browser: Browser, lang: Lang): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addCookies([
    { name: "nivasgo-locale", value: lang, url: WEB_URL },
    { name: "nivasgo-admin-locale", value: lang, url: ADMIN_URL },
  ]);
  return context.newPage();
}

const email = (lang: Lang, who: string) => `shot-${who}-${lang}-${Date.now()}@example.com`;

for (const lang of LANGS) {
  test(`log in, forgot password, admin (${lang})`, async ({ browser }) => {
    const page = await pageIn(browser, lang);
    await page.goto(`${WEB_URL}/login`);
    await shot(page, "login", lang);
    await page.goto(`${WEB_URL}/forgot-password`);
    await shot(page, "forgot-password", lang);
    await page.goto(`${ADMIN_URL}/login`);
    await shot(page, "admin-login", lang);
  });

  test(`sign up, check email, verify banner, verify page (${lang})`, async ({ browser }) => {
    const page = await pageIn(browser, lang);
    const address = email(lang, "tenant");
    await page.goto(`${WEB_URL}/signup`);
    await page.locator("main fieldset button").first().click(); // the tenant choice
    await page.locator("input[autocomplete=name]").fill("Sravya Shot");
    await page.locator("input[type=email]").fill(address);
    await page.locator("input[autocomplete=tel-national]").fill(randomPhone().slice(3));
    await page.locator("input[type=password]").fill(demoPassword());
    await page.locator("main input[type=checkbox]").check();
    await shot(page, "signup-tenant", lang);
    const since = new Date();
    await page.locator("main form button[type=submit]").click();
    await expect(page.locator("main [role=status] h2")).toBeVisible();
    await shot(page, "signup-check-email", lang);
    await page.locator("main [role=status] button").click();
    await expect(page.getByTestId("verify-email-banner")).toBeVisible();
    await shot(page, "verify-banner", lang);
    const { link } = await emailFromMailpit(address, since, "");
    await page.goto(link!);
    await shot(page, "verify-email-page", lang);
  });

  test(`owner sign up (${lang})`, async ({ browser }) => {
    const page = await pageIn(browser, lang);
    await page.goto(`${WEB_URL}/owner/signup`);
    await page.locator("input[autocomplete=name]").fill("Ramesh Shot");
    await page.locator("input[type=email]").fill(email(lang, "owner"));
    await page.locator("input[autocomplete=tel-national]").fill(randomPhone().slice(3));
    await page.locator("input[type=password]").fill(demoPassword());
    await page.locator("input[autocomplete=organization]").fill("Sri Lakshmi Residency");
    await page.locator("main input[type=checkbox]").check();
    await shot(page, "signup-owner", lang);
  });

  test(`guest request waits for its link; confirm page (${lang})`, async ({ browser }) => {
    const page = await pageIn(browser, lang);
    const address = email(lang, "guest");
    await page.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
    await page.locator("main article h2 a", { hasText: PG }).first().click();
    await page.locator('a[href*="/request?type=visit"]').first().click();
    await page.locator("main section button[type=button]").first().click(); // Continue as guest
    await page.locator("main").getByRole("group").nth(1).getByRole("button").first().click(); // the first time
    await page.locator("input[autocomplete=name]").fill("Anjali Shot");
    await page.locator("input[type=email]").fill(address);
    await page.locator("input[autocomplete=tel-national]").fill(randomPhone().slice(3));
    await page.locator("main input[type=checkbox]").last().check();
    await shot(page, "guest-details", lang);
    const since = new Date();
    await page.locator("main form button[type=submit]").click();
    await expect(page.locator("main [role=status] h2")).toBeVisible();
    await shot(page, "guest-check-email", lang);
    const { link } = await emailFromMailpit(address, since, "");
    await page.goto(link!);
    await shot(page, "guest-confirm", lang);
    await page.locator("main button").last().click();
    await expect(page.getByTestId("guest-confirmed")).toBeVisible();
    await shot(page, "guest-confirmed", lang);
  });
}
