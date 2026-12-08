import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits } from "../stack";
import { en, loginWithOtp, openOwnerPage, useEnglish } from "../tests/helpers";

// Evidence for fix/owner-listing-property-switch: Listing after switching property, at 390 and 1366.
const QA_DIR = process.env.QA_DIR ?? "2026-12-09-owner-photos";
const outDir = fileURLToPath(new URL(`../../../docs/qa/${QA_DIR}/`, import.meta.url));
mkdirSync(outDir, { recursive: true });

test("owner listing after switching property", async ({ browser }) => {
  for (const width of [390, 1366]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await useEnglish(context);
    const page = await context.newPage();
    clearRateLimits();
    await loginWithOtp(page, WEB_URL, SEED_OWNER_PHONE);
    await openOwnerPage(page, "/owner/listing", "Sri Sai Ladies Hostel");
    await openOwnerPage(page, "/owner/listing", "Ashoka Men's PG");
    await expect(page.getByLabel(en("oc.le.name"))).toHaveValue("Ashoka Men's PG");
    await page.waitForLoadState("networkidle");
    await page.screenshot({
      path: `${outDir}local-fresh-owner-listing-switch-${width}.jpg`,
      fullPage: true,
      type: "jpeg",
      quality: 80,
    });
    await context.close();
  }
});
