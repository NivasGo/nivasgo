import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { loginWithOtp } from "../tests/helpers";

// Photo editor zoom warning (follow-ups 2026-12-10, item D): the "small photo" note appears at the zoom slider as
// the crop drops below 1200 px. Evidence only; CI never runs it. Against the local stack:
//   $env:E2E_WEB_URL="http://localhost:3100"; $env:E2E_MAILPIT_URL="http://localhost:8225"
//   pnpm --filter @nivasgo/e2e shots photo-zoom.shots.ts
const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3100";
const OWNER = process.env.OWNER_PHONE ?? "+919000010001"; // Ramesh K., Sri Sai Hostels (seed)
const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-10-followups/D-zoom/", import.meta.url),
);
mkdirSync(outDir, { recursive: true });

test.setTimeout(300_000);

for (const w of [360, 390] as const) {
  test(`zoom warning follows the slider at ${w}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: w, height: 844 } });
    await context.addCookies([{ name: "nivasgo-locale", value: "en", url: WEB }]);
    const page = await context.newPage();
    await loginWithOtp(page, WEB, OWNER);
    // A 3600x2400 photo: the editor works on 2400x1600, so the crop stays 1200 px or wider up to a zoom of about 1.78.
    const big = fileURLToPath(
      new URL("../../../apps/mobile/.maestro/fixtures/big-landscape.jpg", import.meta.url),
    );
    for (const locale of ["en", "te"] as const) {
      await context.addCookies([{ name: "nivasgo-locale", value: locale, url: WEB }]);
      await page.goto(`${WEB}/owner/listing`);
      await page.getByTestId("photo-input").setInputFiles(big);
      const editor = page.getByRole("dialog");
      await expect(editor.getByTestId("crop-stage")).toBeVisible();
      const zoom = editor.getByLabel(locale === "en" ? "Zoom" : "జూమ్");
      const warn = editor.getByTestId("pe-zoom-warn");
      for (const z of ["1", "1.7", "1.9", "4"]) {
        await zoom.fill(z);
        await zoom.scrollIntoViewIfNeeded();
        if (Number(z) < 1.78) await expect(warn).toBeHidden();
        else await expect(warn).toBeVisible();
        await page.screenshot({ path: `${outDir}web-${w}-${locale}-zoom${z}.png` });
      }
      await page.reload(); // leaves the editor without saving anything
    }
    await context.close();
  });
}
