import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";

// Search page at phone widths, en + te (docs/qa/2026-12-10-followups/). Evidence only; CI never runs it.
//   $env:E2E_WEB_URL="http://localhost:3300"; $env:SHOT_DIR="item2"; pnpm --filter @nivasgo/e2e shots followups-search.shots.ts
const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3200";
const dir = process.env.SHOT_DIR ?? "item2";
const prefix = process.env.SHOT_PREFIX ?? "after";
const out = fileURLToPath(
  new URL(`../../../docs/qa/2026-12-10-followups/${dir}/`, import.meta.url),
);
mkdirSync(out, { recursive: true });

for (const loc of ["en", "te"] as const) {
  for (const width of [360, 390]) {
    test(`search ${loc} ${width}`, async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      await ctx.addCookies([{ name: "nivasgo-locale", value: loc, url: WEB }]);
      const page = await ctx.newPage();
      await page.goto(`${WEB}/search?city=hyderabad`);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      const m = await page.evaluate(() => {
        const bad: string[] = [];
        document.querySelectorAll("main a, main button, main select, main input").forEach((e) => {
          const r = (e as HTMLElement).getBoundingClientRect();
          if (r.width && r.height && r.height < 43.5)
            bad.push(
              `${e.tagName} ${(e.textContent ?? "").trim().slice(0, 24)} h=${Math.round(r.height)}`,
            );
        });
        const clipped: string[] = [];
        document.querySelectorAll("main *").forEach((e) => {
          const h = e as HTMLElement;
          if (h.scrollWidth > h.clientWidth + 1 && getComputedStyle(h).overflowX !== "visible")
            clipped.push(
              `${h.tagName}.${String(h.className).slice(0, 40)} ${h.scrollWidth}>${h.clientWidth}`,
            );
        });
        return {
          sideways: document.documentElement.scrollWidth > window.innerWidth,
          small: bad.slice(0, 15),
          clipped: clipped.slice(0, 15),
        };
      });
      console.log(`[audit] ${loc} ${width}`, JSON.stringify(m));
      await page.screenshot({
        path: `${out}${prefix}-search-${loc}-${width}.png`,
        clip: { x: 0, y: 0, width, height: 1500 },
      });
      const link = page.locator("main article h2 a, main article h3 a").first();
      const box = await link.boundingBox();
      console.log(`[card-link] ${loc} ${width} height=${Math.round(box?.height ?? 0)}`);
      await page
        .locator("main article")
        .first()
        .screenshot({ path: `${out}${prefix}-card-${loc}-${width}.png` });
      await ctx.close();
    });
  }
}
