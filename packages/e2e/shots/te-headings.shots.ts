import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type BrowserContext, type Page } from "@playwright/test";
import { loginWithOtp } from "../tests/helpers";

// Telugu headings on every tenant and owner page of the web at 360 (evidence for the virama fix, #182).
// Evidence only, CI never runs it. Against the local stack (`pnpm local:up`):
//   $env:E2E_WEB_URL="http://localhost:3200"; $env:E2E_MAILPIT_URL="http://localhost:8225"
//   pnpm --filter @nivasgo/e2e shots te-headings.shots.ts
// Writes web-te-360-<page>.png and headings.json (each page's h1/h2 text and font) to docs/qa/2026-12-10-te-headings/.
const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3200";
const OWNER = "+919000010001";
const TENANT = "+919000019997";
const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-10-te-headings/", import.meta.url));
mkdirSync(outDir, { recursive: true });
const found: Record<string, { text: string; font: string }[]> = {};

const TENANT_PUBLIC = [
  "",
  "search?city=hyderabad",
  "login",
  "signup",
  "forgot-password",
  "help",
  "safety",
  "transparency",
  "contact",
  "list-your-pg",
  "shortlist",
];
const TENANT_LOGGED_IN = ["account", "bookings", "shortlist", "complaints", "reviews"];
const OWNER_PAGES = [
  "owner",
  "owner/money",
  "owner/residents",
  "owner/beds",
  "owner/tasks",
  "owner/more",
  "owner/account",
  "owner/billing",
  "owner/book",
  "owner/book/add",
  "owner/book/bills",
  "owner/book/cash",
  "owner/book/categories",
  "owner/book/claims",
  "owner/book/deposits",
  "owner/book/reports",
  "owner/complaints",
  "owner/compliance",
  "owner/listing",
  "owner/listing/check-crops",
  "owner/move-in",
  "owner/payments",
  "owner/reports",
  "owner/requests",
  "owner/reviews",
  "owner/rooms",
  "owner/staff",
  "owner/team",
];

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);

async function telugu(context: BrowserContext): Promise<void> {
  await context.addCookies([{ name: "nivasgo-locale", value: "te", url: WEB }]);
}

async function shoot(page: Page, prefix: string, path: string): Promise<void> {
  await page
    .goto(`${WEB}/${path}`, { waitUntil: "networkidle", timeout: 20_000 })
    .catch(() => undefined);
  await page.waitForTimeout(400);
  const name = `${prefix}-${path.replace(/\?.*$/, "").replace(/\//g, "-") || "home"}`;
  found[name] = await page.$$eval("h1, h2, h3", (els) =>
    els.slice(0, 8).map((e) => ({
      text: (e.textContent ?? "").trim().slice(0, 80),
      font: getComputedStyle(e).fontFamily,
    })),
  );
  await page.screenshot({ path: `${outDir}web-te-360-${name}.png` });
}

test("tenant pages in Telugu at 360", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
  await telugu(context);
  const page = await context.newPage();
  for (const p of TENANT_PUBLIC) await shoot(page, "tenant", p);
  await context.clearCookies();
  await loginWithOtp(page, WEB, TENANT);
  await telugu(context);
  for (const p of TENANT_LOGGED_IN) await shoot(page, "tenant-in", p);
  await context.close();
});

test("owner pages in Telugu at 360", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await context.newPage();
  await loginWithOtp(page, WEB, OWNER);
  await telugu(context);
  for (const p of OWNER_PAGES) await shoot(page, "owner", p);
  await context.close();
  writeFileSync(`${outDir}headings.json`, JSON.stringify(found, null, 1));
});
