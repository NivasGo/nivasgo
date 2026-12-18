import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN_URL, MAILPIT_URL, SEED_OWNER_PHONE, WEB_URL, randomPhone } from "../stack";
import { demoPassword, emailFor, logIn } from "../tests/helpers";

// Hindi as a third language: the home page, a listing, login, the owner's Today, the admin login and one email, at
// 390 px in English, Telugu and Hindi, against the local stack built from this branch (`pnpm local:up`).
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts hindi.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-18-hindi/", import.meta.url));
const LANGS = ["en", "te", "hi"] as const;
type Lang = (typeof LANGS)[number];

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

async function shot(page: Page, name: string, lang: Lang): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(500);
  mkdirSync(outDir, { recursive: true });
  const file = `${lang}-${name}-390.png`;
  await page.screenshot({ path: `${outDir}${file}`, fullPage: true });
  console.log(file);
}

async function setLang(page: Page, lang: Lang): Promise<void> {
  await page.context().addCookies([
    { name: "nivasgo-locale", value: lang, url: WEB_URL },
    { name: "nivasgo-admin-locale", value: lang, url: ADMIN_URL },
  ]);
}

async function pageIn(browser: Browser, lang: Lang): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await setLang(page, lang);
  return page;
}

for (const lang of LANGS) {
  test(`public pages and admin login (${lang})`, async ({ browser }) => {
    const page = await pageIn(browser, lang);
    await page.goto(`${WEB_URL}/`);
    await shot(page, "home", lang);
    await page.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
    await page.locator("main article h2 a").first().click();
    await shot(page, "listing", lang);
    await page.goto(`${WEB_URL}/login`);
    await shot(page, "login", lang);
    await page.goto(`${ADMIN_URL}/login`);
    await shot(page, "admin-login", lang);
  });

  test(`owner Today (${lang})`, async ({ browser }) => {
    const page = await pageIn(browser, "en"); // the login form is found by its English labels
    await logIn(page, WEB_URL, SEED_OWNER_PHONE);
    await page.waitForURL(/\/owner/);
    await setLang(page, lang);
    await page.goto(`${WEB_URL}/owner`);
    await shot(page, "owner-today", lang);
  });

  test(`email (${lang})`, async ({ browser }) => {
    const page = await pageIn(browser, lang);
    const since = new Date();
    // A new tenant signs up in this language: the "confirm your email" message is sent in it (request language).
    const address = `shot-hindi-${lang}-${Date.now()}@example.com`;
    await page.goto(`${WEB_URL}/signup`);
    await page.locator("main fieldset button").first().click(); // the tenant choice
    await page.locator("input[autocomplete=name]").fill("Sravya Shot");
    await page.locator("input[type=email]").fill(address);
    await page.locator("input[autocomplete=tel-national]").fill(randomPhone().slice(3));
    await page.locator("input[type=password]").fill(demoPassword());
    await page.locator("main input[type=checkbox]").check();
    await page.locator("main form button[type=submit]").click();
    await expect(page.locator("main [role=status] h2")).toBeVisible();
    let id = "";
    for (let i = 0; i < 40 && !id; i++) {
      const list = (await (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=20`)).json()) as {
        messages: { ID: string; Created: string; Subject: string; To?: { Address: string }[] }[];
      };
      const hit = list.messages.find(
        (m) =>
          new Date(m.Created).getTime() >= since.getTime() - 1000 &&
          (m.To ?? []).some((t) => t.Address === address),
      );
      if (hit) id = hit.ID;
      else await new Promise((r) => setTimeout(r, 500));
    }
    expect(id).not.toBe("");
    await page.goto(`${MAILPIT_URL}/view/${id}.html`);
    await shot(page, "email", lang);
  });
}
