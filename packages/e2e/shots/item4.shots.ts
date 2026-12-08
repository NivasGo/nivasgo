import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { MAILPIT_URL, WEB_URL } from "../stack";
import { loginWithOtp, useEnglish } from "../tests/helpers";

// Srini's report item 4 (2026-12-08), against the local stack built from this branch (`pnpm local:up`):
// Remind opens WhatsApp in a new tab on a desktop and in the same tab on a phone; a pay link replaced by a newer
// Remind says "This link was replaced" (en, te), an unknown one says it doesn't work; and the monthly summary email
// with a loss, in Mailpit (MAIL_ID = the Mailpit message id). wa.me is answered here, never opened.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts item4.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-08-accept-fix/", import.meta.url));
const OWNER = "+919000010001";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1366, height: 768 };

test.setTimeout(600_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

async function shot(page: Page, name: string, lang: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(400);
  mkdirSync(outDir, { recursive: true });
  const file = `local-fresh-${name}-${lang}-${page.viewportSize()?.width ?? 0}.png`;
  await page.screenshot({ path: `${outDir}${file}` });
  console.log(`${file}: ${new URL(page.url()).pathname.replace(/\/pay\/[\w-]+/, "/pay/<token>")}`);
}

const payToken = (waUrl: string) =>
  /\/pay\/([\w-]{16,64})/.exec(new URL(waUrl).searchParams.get("text") ?? "")?.[1] ?? "";

test("Remind: new tab on desktop, same tab on a phone; the replaced link's page", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: DESKTOP });
  await useEnglish(context);
  await context.route("https://wa.me/**", (r) =>
    r.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>wa.me (answered locally)</title><h1>wa.me</h1>",
    }),
  );
  const page = await context.newPage();
  await loginWithOtp(page, WEB_URL, OWNER);
  await page.waitForURL(/\/owner/);
  await page.goto(`${WEB_URL}/owner`);
  const remind = page.locator("section[aria-labelledby=needs-you-now]").getByTestId("remind");

  // Desktop: two Reminds for the same resident, each in a new tab; the console stays where it was.
  const tokens: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [tab] = await Promise.all([context.waitForEvent("page"), remind.first().click()]);
    await tab.waitForURL(/wa\.me/);
    console.log(
      `desktop Remind ${i + 1}: new tab host ${new URL(tab.url()).host}, console ${page.url()}`,
    );
    expect(new URL(tab.url()).host).toBe("wa.me");
    expect(new URL(page.url()).pathname).toBe("/owner");
    tokens.push(payToken(tab.url()));
    await tab.close();
  }
  await shot(page, "remind-desktop-console-still-open", "en");
  expect(tokens[0], "the reminder carries a pay link (online payment on)").toMatch(/\S{16,}/);
  expect(tokens[1]).not.toBe(tokens[0]);

  // Phone: the same tab goes to wa.me (the WhatsApp app takes over); no new tab.
  await page.setViewportSize(PHONE);
  await page.goto(`${WEB_URL}/owner`);
  let opened = 0;
  context.on("page", () => opened++);
  await Promise.all([page.waitForURL(/wa\.me/), remind.first().click()]);
  console.log(`phone Remind: same tab now at ${new URL(page.url()).host}, new tabs ${opened}`);
  expect(opened).toBe(0);
  tokens.push(payToken(page.url()));
  await context.close();

  // The tenant opens the first (replaced) link, the newest one and an unknown one: no login.
  const tenant = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  const pay = await tenant.newPage();
  for (const lang of ["en", "te"] as const) {
    await tenant.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
    await pay.goto(`${WEB_URL}/pay/${tokens[0]}`);
    await expect(pay.getByTestId("pay-replaced")).toBeVisible();
    await shot(pay, "pay-replaced", lang);
  }
  await tenant.addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);
  await pay.goto(`${WEB_URL}/pay/${tokens[2]}`);
  await shot(pay, "pay-latest", "en");
  await pay.goto(`${WEB_URL}/pay/not-a-real-pay-link-token`);
  await expect(pay.getByTestId("pay-invalid")).toBeVisible();
  await shot(pay, "pay-invalid", "en");
  await tenant.close();
});

test("monthly summary email with a loss, in Mailpit", async ({ browser }) => {
  const id = process.env.MAIL_ID;
  test.skip(!id, "only with MAIL_ID");
  const page = await browser.newPage({ viewport: DESKTOP });
  await page.goto(`${MAILPIT_URL}/view/${id}`);
  await page.waitForLoadState("networkidle");
  await shot(page, "monthly-email-loss", process.env.MAIL_LANG ?? "en");
});
