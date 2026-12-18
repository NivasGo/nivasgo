import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";

// Scratch peek used while building (the final shots are in qa-lead-final.shots.ts).
const outDir = fileURLToPath(new URL("../../../.shots-tmp/", import.meta.url));
test("peek", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const page: Page = await ctx.newPage();
  await page.goto(`${WEB_URL}/search?city=hyderabad`);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: `${outDir}search-360.png` });
});
