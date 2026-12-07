import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type Browser, type Locator, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Owner walk fixes (Srini, 2026-12-07, items 3-5): Remind on WhatsApp (Residents cards, Today's "hasn't paid"
// rows), the owner log in / sign-up picture, and the loss wording of Income & expenses. Real captures of the
// running local stack (`pnpm local:up`; docs/PLAYBOOK.md H1), as the seed owner of Ashoka Men's PG.
//   $env:QA_PHASE = "before"; pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts owner-walk.shots.ts
// QA_PHASE=after also clicks Remind, catches the wa.me address the browser is sent to (wa.me itself is never
// opened: the request is answered with an empty page here) and writes the decoded text to remind-text.txt.

const PHASE = process.env.QA_PHASE === "after" ? "after" : "before";
const outDir = fileURLToPath(
  new URL(`../../../docs/qa/2026-12-07-owner-walk/${PHASE}/`, import.meta.url),
);
const OWNER = "+919000010001"; // Ramesh K., Sri Sai Hostels: runs Ashoka Men's PG (seed)
const PROPERTY = "Ashoka Men's PG";
const PHONE = { width: 390, height: 844 };
const LAPTOP = { width: 1366, height: 768 };

test.setTimeout(900_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function language(page: Page, lang: "en" | "te"): Promise<void> {
  await page.context().addCookies([
    { name: "nivasgo-locale", value: lang, url: WEB_URL },
    { name: "nivasgo-admin-locale", value: lang, url: ADMIN_URL },
  ]);
}

function file(name: string, lang: string, width: number): string {
  mkdirSync(outDir, { recursive: true });
  return `${outDir}local-fresh-${PHASE}-${name}-${lang}-${width}.png`;
}

/** The window as a person sees it (what is visible without scrolling). */
async function shot(page: Page, path: string, name: string, lang: string): Promise<void> {
  await page.goto(`${WEB_URL}${path}`);
  await settle(page);
  const w = page.viewportSize()?.width ?? 0;
  await page.screenshot({ path: file(name, lang, w) });
  console.log(`${name}-${lang}-${w}: ${page.url()}`);
}

/** One part of the page, scrolled into view: the window with that part in it. */
async function part(
  page: Page,
  path: string,
  target: (p: Page) => Locator,
  name: string,
  lang: string,
) {
  await page.goto(`${WEB_URL}${path}`);
  await settle(page);
  const el = target(page).first();
  await el.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  const w = page.viewportSize()?.width ?? 0;
  await page.screenshot({ path: file(name, lang, w) });
  console.log(`${name}-${lang}-${w}: ${page.url()}`);
}

async function owner(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: LAPTOP });
  await useEnglish(context);
  const page = await context.newPage();
  await loginWithOtp(page, WEB_URL, OWNER);
  await page.waitForURL(/\/owner/);
  await page.goto(`${WEB_URL}/owner`);
  const switcher = page.getByLabel(en("oc.switchProperty"));
  const value = await switcher.locator("option", { hasText: PROPERTY }).getAttribute("value");
  if (value && (await switcher.inputValue()) !== value) {
    await switcher.selectOption(value);
    await page.waitForLoadState("networkidle");
  }
  await context.clearCookies({ name: "nivasgo-owner-nav" });
  return page;
}

test(`owner log in and sign-up ${PHASE}`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: LAPTOP });
  const page = await context.newPage();
  for (const lang of ["en", "te"] as const) {
    await language(page, lang);
    for (const size of [PHONE, LAPTOP]) {
      await page.setViewportSize(size);
      await shot(page, "/owner/login", "login", lang);
      await shot(page, "/owner/signup", "signup", lang);
    }
  }
  await context.close();
});

test(`owner screens ${PHASE}`, async ({ browser }) => {
  const page = await owner(browser);
  const needs = (p: Page) => p.locator("#needs-you-now");
  const unpaid = (p: Page) =>
    p.getByRole("link", { name: new RegExp(`^${en("today.recordRent")} · `) });
  for (const lang of ["en", "te"] as const) {
    await language(page, lang);
    for (const size of lang === "en" ? [PHONE, LAPTOP] : [PHONE]) {
      await page.setViewportSize(size);
      const w = size.width;
      // Residents: cards on phones (Remind for those who owe, WhatsApp for the others), the table from 768.
      await part(
        page,
        "/owner/residents",
        (p) => (w < 768 ? p.locator("ul li").filter({ hasText: "₹" }) : p.locator("table")),
        "residents",
        lang,
      );
      // Phones: the card of the first resident who owes (Remind there; before: WhatsApp).
      if (w < 768)
        await part(
          page,
          "/owner/residents",
          (p) => p.locator("ul li").filter({ has: p.locator("dd.text-danger") }),
          "residents-owing",
          lang,
        );
      // Today: the "hasn't paid" rows of Needs you now.
      if (lang === "en") await part(page, "/owner", unpaid, "today-unpaid", lang);
      else await part(page, "/owner", needs, "today-unpaid", lang);
      // Income & expenses: this month's figure, and Reports for this month and for last month.
      // The month's figure is the last tile of the first grid (before: "Profit · This month" with "-₹").
      await part(
        page,
        "/owner/book",
        (p) => p.locator("main div.grid").first().locator(":scope > div").last(),
        "income-expenses",
        lang,
      );
      await shot(page, "/owner/book/reports", "reports-month", lang);
      await shot(page, "/owner/book/reports?period=last", "reports-last", lang);
    }
  }

  if (PHASE === "before") return;
  // The reminder text: click Remind, catch where the new tab is sent (wa.me is answered here, never opened).
  await language(page, "en");
  await page.setViewportSize(PHONE);
  await page
    .context()
    .route("https://wa.me/**", (r) =>
      r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>x</title>" }),
    );
  const lines: string[] = [
    "# Remind: the wa.me text, decoded (local-fresh, after)",
    "",
    "Captured by packages/e2e/shots/owner-walk.shots.ts: Remind clicked on the local stack, the wa.me address the new",
    "tab was sent to, decoded. The phone number is a fictional seed number. The language is the resident's (chosen at",
    "move-in). The pay link's token is removed here: the link is the resident's credential to pay.",
    "",
  ];
  for (const [path, where] of [
    ["/owner/residents", "Residents card"],
    ["/owner", "Today, hasn't paid"],
  ] as const) {
    await page.goto(`${WEB_URL}${path}`);
    await settle(page);
    const buttons = page.getByTestId("remind");
    const count = Math.min(await buttons.count(), 2);
    for (let i = 0; i < count; i++) {
      const [tab] = await Promise.all([
        page.context().waitForEvent("page"),
        buttons.nth(i).click(),
      ]);
      await tab.waitForURL(/wa\.me/, { timeout: 30_000 });
      const url = new URL(tab.url());
      // The pay link's token is the resident's credential: it is not written into the repo.
      const text = (url.searchParams.get("text") ?? "").replace(
        /\/pay\/[\w-]{16,64}/g,
        "/pay/<token, removed here>",
      );
      lines.push(
        `## ${where} ${i + 1}`,
        "",
        `wa.me number: ${url.pathname.slice(1)}`,
        "",
        "```",
        text,
        "```",
        "",
      );
      await tab.close();
    }
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}remind-text.md`, lines.join("\n"));
});
