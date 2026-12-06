import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL, otpFromMailpit } from "../stack";
import { en, useEnglish } from "../tests/helpers";

// Walk follow-ups 6, 8, 9 and the Plan & billing button (docs/qa/2026-12-05-batch/FINAL-REPORT.md) on the local
// stack, before and after: search cards' price wording, the menu's "Today", a re-seed while search is cached, and
// the current plan's card. Screenshots into docs/qa/2026-12-05-followups/local-fresh-<SHOT_PREFIX>-<name>-<w>.png.
//   $env:SHOT_PREFIX="after"; pnpm exec playwright test -c playwright.shots.config.ts followups-web.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-05-followups/", import.meta.url));
mkdirSync(outDir, { recursive: true });
const PREFIX = process.env.SHOT_PREFIX ?? "after";
const OWNER = "+919000010001";
const COMPOSE = fileURLToPath(
  new URL("../../../infra/docker-compose.railway.yml", import.meta.url),
);

test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });
test.describe.configure({ mode: "default" });

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
  const w = page.viewportSize()?.width ?? 0;
  const file = `local-fresh-${PREFIX}-${name}-${w}.png`;
  await page.screenshot({ path: `${outDir}${file}`, fullPage: true });
  console.log(`[shot] ${file}  ${page.url().replace(WEB_URL, "")}`);
}

async function person(browser: Browser, width: number): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    isMobile: phone,
    hasTouch: phone,
  });
  await useEnglish(context);
  return context.newPage();
}

test("6: search cards' price wording", async ({ browser }) => {
  for (const width of [390, 1366]) {
    const page = await person(browser, width);
    await page.goto(`${WEB_URL}/search?city=hyderabad&q=gachibowli`);
    const price = await page.locator("main article").first().innerText();
    console.log(`  6 (${width}): ${price.match(/From ₹[\d,]+[^\n,]*/)?.[0] ?? "(no price line)"}`);
    await shot(page, "search");
    await page.context().close();
  }
});

test("8: the menu's Today on a listing", async ({ browser }) => {
  const page = await person(browser, 390);
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=nandini`);
  await page.locator("main article h2 a").first().click();
  await page.waitForURL(/\/listing\//);
  const today = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
  }).format(new Date());
  const tag = page.getByText(en("menu.today"), { exact: true }).first();
  await tag.scrollIntoViewIfNeeded().catch(() => undefined);
  const card = await tag
    .locator("xpath=ancestor::*[self::li or self::div][1]")
    .innerText()
    .catch(() => "(no Today tag)");
  console.log(
    `  8: India today is ${today}; the Today tag's day card: ${card.replace(/\n/g, " | ").slice(0, 80)}`,
  );
  await shot(page, "listing-menu");
  await page.context().close();
});

test("9: a re-seed while search pages are cached", async ({ browser }) => {
  const page = await person(browser, 390);
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=gachibowli`);
  const before = await page.locator("main article h2 a").first().getAttribute("href");
  console.log("  9: re-seeding (seed --reset) ...");
  execFileSync(
    "docker",
    ["compose", "-f", COMPOSE, "run", "--rm", "seed", "python", "-m", "scripts.seed", "--reset"],
    {
      stdio: "ignore",
      timeout: 300_000,
    },
  );
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=gachibowli`);
  const href = await page.locator("main article h2 a").first().getAttribute("href");
  console.log(`  9: first card links to ${href} (before the re-seed: ${before})`);
  const listing = await page.goto(`${WEB_URL}${href}`);
  console.log(`  9: listing page HTTP ${listing?.status()}`);
  await shot(page, "after-reseed-listing");
  const request = await page.goto(`${WEB_URL}${href}/request?type=book`);
  console.log(`  9: request page HTTP ${request?.status()}`);
  await shot(page, "after-reseed-request");
  await page.context().close();
});

test("billing: the current plan's card", async ({ browser }) => {
  for (const width of [390, 1366]) {
    const page = await person(browser, width);
    execFileSync("docker", [
      "exec",
      "nivasgo-local-postgres-1",
      "psql",
      "-U",
      "postgres",
      "-d",
      "nivasgo",
      "-qc",
      "DELETE FROM rate_limit_events",
    ]);
    await page.goto(`${WEB_URL}/login`);
    const useCode = page.getByRole("button", { name: en("login.useCode") });
    if (await useCode.isVisible().catch(() => false)) await useCode.click();
    await page.getByLabel(en("login.phone")).fill(OWNER.slice(3));
    const since = new Date();
    await page.getByRole("button", { name: en("login.sendOtp") }).click();
    await page.getByLabel(en("login.code")).fill(await otpFromMailpit(OWNER, since));
    await page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 20_000 });
    await page.goto(`${WEB_URL}/owner/billing`);
    const buttons = await page.getByRole("button", { name: /^Choose / }).allInnerTexts();
    console.log(`  billing (${width}): plan buttons: ${buttons.join(" | ")}`);
    await shot(page, "billing");
    await page.context().close();
  }
});
