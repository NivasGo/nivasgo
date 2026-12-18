import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type BrowserContext, type Page } from "@playwright/test";
import { API_URL, SEED_OWNER_PHONE, WEB_URL } from "../stack";
import { demoPassword, emailFor, logIn } from "../tests/helpers";

// QA lead fixes: search on a phone, home "Hi" chip, Request to book (open-request notice, room radios, women-only
// confirm), booking sent page, owner Money "Loss" and Payment settings, at 360 / 768 / 1366 in en, te, hi.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts qa-lead.shots.ts
const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-18-qa-lead/", import.meta.url));
const WIDTHS = [360, 768, 1366] as const;
const LANGS = ["en", "te", "hi"] as const;
type Lang = (typeof LANGS)[number];
const TENANT_PHONE = "+919000019997";

test.describe.configure({ mode: "serial" });
test.setTimeout(900_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

async function shot(page: Page, name: string, width: number, lang: Lang): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(400);
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: `${outDir}${name}-${width}-${lang}.png`, fullPage: true });
}

async function setLang(ctx: BrowserContext, lang: Lang): Promise<void> {
  await ctx.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
}

async function girlsSlug(page: Page): Promise<string> {
  await page.goto(`${WEB_URL}/search?city=hyderabad&gender=girls`);
  const href = await page.locator("main article h2 a").first().getAttribute("href");
  return (href ?? "").split("/").pop() ?? "";
}

let slug = "";
let sentUrl = "";

test("search and home, signed out and signed in", async ({ browser }) => {
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await ctx.newPage();
    for (const lang of LANGS) {
      await setLang(ctx, lang);
      await page.goto(`${WEB_URL}/search?city=hyderabad`);
      await shot(page, "search", width, lang);
    }
    await setLang(ctx, "en");
    await logIn(page, WEB_URL, TENANT_PHONE);
    for (const lang of LANGS) {
      await setLang(ctx, lang);
      await page.goto(`${WEB_URL}/`);
      await shot(page, "home-signed-in", width, lang);
    }
    if (!slug) slug = await girlsSlug(page);
    await ctx.close();
  }
});

test("request to book: women-only confirm, room radios, then the open-request notice", async ({
  browser,
}) => {
  // Before: the form (an open request from earlier runs would already show its notice).
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await ctx.newPage();
    await setLang(ctx, "en");
    await logIn(page, WEB_URL, TENANT_PHONE);
    for (const lang of LANGS) {
      await setLang(ctx, lang);
      await page.goto(`${WEB_URL}/listing/${slug}/request?type=book`);
      await shot(page, "request-book", width, lang);
    }
    if (width === 1366 && !sentUrl) {
      await setLang(ctx, "en");
      await page.goto(`${WEB_URL}/listing/${slug}/request?type=book`);
      if (!(await page.getByTestId("request-already-open").count())) {
        await page.getByRole("checkbox").first().check();
        await page.getByRole("checkbox").last().check();
        await page.getByRole("button", { name: "Request to book", exact: true }).last().click();
        await page.waitForURL(/\/bookings\?sent=1/, { timeout: 60_000 }).catch(() => undefined);
        sentUrl = page.url();
      }
    }
    await ctx.close();
  }
  // After: the notice before the form, and the booking-sent page.
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await ctx.newPage();
    await setLang(ctx, "en");
    await logIn(page, WEB_URL, TENANT_PHONE);
    for (const lang of LANGS) {
      await setLang(ctx, lang);
      await page.goto(`${WEB_URL}/listing/${slug}/request?type=book`);
      await shot(page, "request-open-notice", width, lang);
      if (sentUrl) {
        await page.goto(sentUrl);
        await shot(page, "booking-sent", width, lang);
      }
    }
    await ctx.close();
  }
});

test("owner: Money with a loss and Payment settings", async ({ browser, request }) => {
  const login = await request.post(`${API_URL}/v1/auth/password/login`, {
    data: { email: emailFor(SEED_OWNER_PHONE), password: demoPassword(), client: "web" },
  });
  const token = ((await login.json()) as { access_token?: string }).access_token;
  const headers = { authorization: `Bearer ${token}` };
  const props = (await (await request.get(`${API_URL}/v1/properties`, { headers })).json()) as
    { id: string }[] | { items?: { id: string }[] };
  const cats = (await (await request.get(`${API_URL}/v1/book/categories`, { headers })).json()) as {
    id: string;
    key: string;
  }[];
  const propertyId = (Array.isArray(props) ? props : props.items)?.[0]?.id;
  const category = cats.find((c) => c.key === "repairs")?.id;
  if (propertyId && category) {
    // A repair bigger than anything received this month, so "So far this month" is a loss.
    await request.post(`${API_URL}/v1/book/entries`, {
      headers,
      data: {
        property_id: propertyId,
        direction: "out",
        amount_paise: 9_000_000,
        method: "bank",
        category_id: category,
        note: "QA shot",
      },
    });
  }
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await ctx.newPage();
    await setLang(ctx, "en");
    await logIn(page, WEB_URL, SEED_OWNER_PHONE);
    for (const lang of LANGS) {
      await setLang(ctx, lang);
      await page.goto(`${WEB_URL}/owner/money`);
      await shot(page, "owner-money", width, lang);
      await page.goto(`${WEB_URL}/owner/payments/settings`);
      await shot(page, "owner-payment-settings", width, lang);
    }
    await ctx.close();
  }
});
