import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL, otpFromMailpit, randomPhone } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Visual QA for the tenant request flow (group C, 2026-12-05): each screen at 390 and 1366 into
// docs/qa/<QA_DIR>/c-<screen>-<w>x<h>.png. Not a test; someone looks at every screenshot.
//   QA_DIR=2026-12-05-batch pnpm exec playwright test -c playwright.shots.config.ts request-flow.shots.ts

const dir = process.env.QA_DIR ?? new Date().toISOString().slice(0, 10);
const outDir = new URL(`../../../docs/qa/${dir}/`, import.meta.url);
const SIZES = [
  [390, 844],
  [1366, 768],
] as const;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  const file = new URL(`c-${name}-${width}x${height}.png`, outDir).pathname.replace(
    /^\/([A-Z]:)/,
    "$1",
  );
  await page.screenshot({ path: file, fullPage: true });
  console.log(`shot c-${name}-${width}x${height}: ${page.url()} title="${await page.title()}"`);
}

async function person(browser: Browser, width: number, height: number): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: phone,
    hasTouch: phone,
  });
  await useEnglish(context);
  return context.newPage();
}

async function openListing(page: Page): Promise<void> {
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await page.locator("main article h2 a").first().click();
  await page.waitForURL(/\/listing\//);
  await page.waitForLoadState("networkidle");
}

test.describe.configure({ mode: "serial" });

test("guest: request to book, consent by the button, stays signed in, summary", async ({
  browser,
}) => {
  for (const [w, h] of SIZES) {
    const guest = await person(browser, w, h);
    await openListing(guest);
    await guest
      .getByRole("link", { name: en("requestToBook") })
      .first()
      .click();
    await guest.waitForURL(/type=book/);
    await shot(guest, "guest-choice"); // the Log in link keeps tab, room and move-in
    const login = guest.locator("main").getByRole("link", { name: en("login"), exact: true });
    console.log(`login link: ${await login.getAttribute("href")}`);
    await guest.getByRole("button", { name: en("guest.continue") }).click();
    const phone = randomPhone();
    await guest.getByLabel(en("signup.name")).fill("Lakshmi QA");
    await guest.getByLabel(en("login.phone")).fill(phone.slice(3));
    await guest.getByLabel(en("guest.emailRequired")).fill(`qa${Date.now()}@example.com`);
    // Send without the boxes ticked: each error shows beside its box.
    await guest
      .locator("main form")
      .getByRole("button", { name: en("login.sendOtp") })
      .click();
    await guest.getByText(en("book.consentNeeded")).waitFor();
    await shot(guest, "guest-book-consent-error");
    await guest.getByLabel(en("book.consent")).check();
    await guest
      .locator("main form")
      .getByRole("button", { name: en("login.sendOtp") })
      .click();
    await guest.getByText(en("error.terms_not_accepted")).waitFor();
    await shot(guest, "guest-book-terms-error");
    await guest.getByLabel(en("login.acceptTerms")).check();
    const since = new Date();
    await guest
      .locator("main form")
      .getByRole("button", { name: en("login.sendOtp") })
      .click();
    const code = await otpFromMailpit(phone, since);
    await shot(guest, "guest-book-code");
    await guest.getByLabel(en("login.code")).fill(code); // six digits send it
    await guest.waitForURL(/\/bookings\?sent=1&ref=BK-/);
    await guest.getByRole("heading", { name: en("guest.setPasswordTitle") }).waitFor();
    await shot(guest, "guest-book-sent");
    await guest.context().close();
  }
});

test("tenant: schedule visit, title follows the tab, summary", async ({ browser }) => {
  for (const [w, h] of SIZES) {
    const page = await person(browser, w, h);
    await loginWithOtp(page, WEB_URL, randomPhone(), { name: "Ravi QA" });
    await page.waitForURL((u) => !u.pathname.endsWith("/login"));
    await openListing(page);
    await page
      .getByRole("link", { name: en("scheduleVisit") })
      .first()
      .click();
    await page.waitForURL(/type=visit/);
    await shot(page, "visit-form");
    await page.getByRole("tab", { name: en("requestToBook") }).click();
    await shot(page, "book-tab");
    await page.getByRole("tab", { name: en("scheduleVisit") }).click();
    await page
      .getByRole("group", { name: en("visit.hours") })
      .getByRole("button")
      .nth(w < 600 ? 1 : 2)
      .click();
    await page.getByRole("button", { name: /^Schedule visit · / }).click();
    await page.waitForURL(/\/bookings\?sent=1&ref=VS-/);
    await shot(page, "visit-sent");
    await page.context().close();
  }
});
