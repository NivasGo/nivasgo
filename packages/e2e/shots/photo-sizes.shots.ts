import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL } from "../stack";
import { loginWithOtp, openOwnerPage, useEnglish } from "../tests/helpers";

// Photo sizes behind Caddy (deploy/README.md "Run it locally"): a tenant browsing search at 390 and 1440 loads thumb
// or card files, never the full photo, and no image fails. Records every image request with its status, and
// screenshots search, a listing and the owner photos screen at 390, 768 and 1440 after scrolling.
//   $env:E2E_WEB_URL="https://nivasgo.localhost"; $env:E2E_MAILPIT_URL="http://localhost:8325"
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts photo-sizes.shots.ts
const QA_DIR = process.env.QA_DIR ?? "2026-12-09-photo-sizes";
const outDir = fileURLToPath(new URL(`../../../docs/qa/${QA_DIR}/`, import.meta.url));
mkdirSync(outDir, { recursive: true });
const PROJECT = process.env.DEPLOY_PROJECT ?? "nivasgo-photos";
/** The deploy stack's database (not the dev one clearRateLimits reaches). */
function clearRateLimits(): void {
  execFileSync("docker", [
    "exec",
    `${PROJECT}-postgres-1`,
    "psql",
    "-U",
    "postgres",
    "-d",
    "nivasgo",
    "-qc",
    "DELETE FROM rate_limit_events",
  ]);
}
const SIZES = [390, 768, 1440] as const;
const HEIGHT: Record<number, number> = { 390: 844, 768: 1024, 1440: 900 };

test.use({ ignoreHTTPSErrors: true, actionTimeout: 30_000, navigationTimeout: 90_000 });
test.setTimeout(600_000);

type Seen = { url: string; status: number; kind: "thumb" | "card" | "full" };
const kindOf = (url: string): Seen["kind"] =>
  /-thumb\.webp/.test(url) ? "thumb" : /-card\.webp/.test(url) ? "card" : "full";

/** Every image response (the media bucket's WebP files) the page loads, with its status. */
function recordImages(page: Page): Seen[] {
  const seen: Seen[] = [];
  page.on("response", (r) => {
    const url = r.url();
    if (r.request().resourceType() === "image" && /\.webp(\?|$)/.test(url)) {
      seen.push({ url, status: r.status(), kind: kindOf(url) });
    }
  });
  return seen;
}

/** Scrolls to the bottom in steps, so every lazy image gets its turn, then back to the top. */
async function scrollAll(page: Page): Promise<void> {
  for (let i = 0; i < 80; i++) {
    const done = await page.evaluate(() => {
      window.scrollBy(0, Math.round(window.innerHeight * 0.6));
      return window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    });
    await page.waitForTimeout(250);
    if (done) break;
  }
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(800);
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function imageState(page: Page): Promise<{ total: number; broken: number; shown: string[] }> {
  return page.evaluate(() => {
    const imgs = [...document.querySelectorAll("main img")].filter(
      (i) => (i as HTMLImageElement).currentSrc !== "",
    ) as HTMLImageElement[];
    return {
      total: imgs.length,
      broken: imgs.filter((i) => !i.complete || i.naturalWidth === 0).length,
      // What each <img> shows: the file the browser picked, and its box and file width in pixels.
      shown: imgs.map(
        (i) =>
          `${i.currentSrc.replace(/^.*\/p\//, "p/")} box ${i.clientWidth}px, file ${i.naturalWidth}px wide`,
      ),
    };
  });
}

const report: string[] = [];
function log(
  title: string,
  seen: Seen[],
  state: { total: number; broken: number; shown: string[] },
): void {
  const count = (k: Seen["kind"]) => seen.filter((s) => s.kind === k).length;
  const bad = seen.filter((s) => s.status >= 400);
  report.push(
    `## ${title}`,
    `images on page: ${state.total}, broken: ${state.broken}; requests: thumb ${count("thumb")}, card ${count("card")}, full ${count("full")}; status >= 400: ${bad.length}`,
    ...seen.map((s) => `${s.status} ${s.kind.padEnd(5)} ${s.url}`),
    "shown:",
    ...state.shown.map((x) => `  ${x}`),
    "",
  );
}

test("tenant search loads thumb and card photos only; screenshots at 390, 768, 1440", async ({
  browser,
}) => {
  for (const width of SIZES) {
    const ctx = await browser.newContext({ viewport: { width, height: HEIGHT[width] } });
    await useEnglish(ctx);
    const page = await ctx.newPage();
    const seen = recordImages(page);
    await page.goto(`${WEB_URL}/search?city=hyderabad`);
    await expect(page.locator("main article").first()).toBeVisible();
    await scrollAll(page);
    const state = await imageState(page);
    const cards = await page.locator("main article").count();
    log(`search ${width}px (${cards} cards)`, seen, state);
    expect(state.broken, `search ${width}: broken images`).toBe(0);
    expect(seen.filter((s) => s.status >= 400)).toEqual([]);
    expect(
      seen.filter((s) => s.kind === "full"),
      `search ${width}: full photos`,
    ).toEqual([]);
    await page.screenshot({
      path: `${outDir}local-fresh-search-${width}.jpg`,
      fullPage: true,
      type: "jpeg",
      quality: 80,
    });

    // A listing: the gallery.
    const listingSeen = recordImages(page);
    await page.locator("main article h2 a").first().click();
    await expect(page).toHaveURL(/\/listing\//);
    await scrollAll(page);
    const listingState = await imageState(page);
    log(`listing ${width}px`, listingSeen, listingState);
    expect(listingState.broken, `listing ${width}: broken images`).toBe(0);
    await page.screenshot({
      path: `${outDir}local-fresh-listing-${width}.jpg`,
      fullPage: true,
      type: "jpeg",
      quality: 80,
    });
    await ctx.close();
  }

  // Owner photos screen.
  for (const width of SIZES) {
    const ctx = await browser.newContext({ viewport: { width, height: HEIGHT[width] } });
    await useEnglish(ctx);
    const page = await ctx.newPage();
    clearRateLimits();
    await loginWithOtp(page, WEB_URL, SEED_OWNER_PHONE);
    const seen = recordImages(page);
    await openOwnerPage(page, "/owner/listing", "Sri Sai Ladies Hostel");
    await scrollAll(page);
    const state = await imageState(page);
    log(`owner photos ${width}px`, seen, state);
    expect(state.broken, `owner photos ${width}: broken images`).toBe(0);
    await page.screenshot({
      path: `${outDir}local-fresh-owner-photos-${width}.jpg`,
      fullPage: true,
      type: "jpeg",
      quality: 80,
    });
    await ctx.close();
  }
  writeFileSync(
    `${outDir}image-requests.md`,
    `# Image requests (Playwright response events)\n\n${report.join("\n")}\n`,
  );
});
