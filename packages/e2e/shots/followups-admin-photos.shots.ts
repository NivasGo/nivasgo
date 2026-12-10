import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { generate } from "otplib";
import { t } from "@nivasgo/i18n";
import { loginWithOtp } from "../tests/helpers";

// Admin photo queue with a re-edited photo (badge, reason, live vs new version) at 360, 390 and 1366, en + te.
// Set REEDIT=1 to first save a re-edit as the owner (the login code is limited to 3 per 15 min).
// Evidence only; CI never runs it. Against the local stack, admin from this worktree:
//   $env:E2E_WEB_URL="http://localhost:3200"; $env:E2E_ADMIN_URL="http://127.0.0.1:3301"; $env:E2E_MAILPIT_URL="http://localhost:8225"
//   pnpm --filter @nivasgo/e2e shots followups-admin-photos.shots.ts
const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3200";
const ADMIN = process.env.E2E_ADMIN_URL ?? "http://127.0.0.1:3301";
const out = fileURLToPath(new URL("../../../docs/qa/2026-12-10-followups/item1/", import.meta.url));
mkdirSync(out, { recursive: true });
test.setTimeout(300_000);

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(500);
}

test("re-edit, then the moderator compares", async ({ browser }) => {
  if (process.env.REEDIT) {
    // The owner saves a brightness change on an approved photo (goes to review).
    const o = await browser.newContext({ viewport: { width: 390, height: 800 } });
    await o.addCookies([{ name: "nivasgo-locale", value: "en", url: WEB }]);
    const op = await o.newPage();
    op.setDefaultTimeout(30_000);
    await loginWithOtp(op, WEB, "+919000010001");
    await op.goto(`${WEB}/owner/listing/check-crops`, { waitUntil: "networkidle" });
    await op
      .locator("main li")
      .filter({ has: op.getByRole("button", { name: t("en", "pe.check.good") }) })
      .getByRole("button", { name: t("en", "pe.check.adjust") })
      .first()
      .click();
    const dlg = op.getByRole("dialog", { name: t("en", "pe.title") });
    await expect(dlg.getByTestId("crop-stage")).toBeVisible();
    await dlg.getByLabel(t("en", "pe.brightness")).fill("35");
    await dlg.getByRole("button", { name: t("en", "pe.save.one") }).click();
    await expect(dlg).toBeHidden({ timeout: 60_000 });
    await o.close();
  }

  const loc0 = "en" as const;
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.addCookies([{ name: "nivasgo-admin-locale", value: "en", url: ADMIN }]);
  const ap = await ctx.newPage();
  ap.setDefaultTimeout(30_000);
  await loginWithOtp(ap, ADMIN, "+919000019999");
  await ap.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 30_000 });
  if (ap.url().includes("/mfa/enroll")) {
    await ap.getByRole("button", { name: t(loc0, "mfa.start") }).click();
    const secret = (await ap.locator("code").first().innerText()).replace(/\s/g, "");
    await ap.getByLabel(t(loc0, "login.code")).fill(await generate({ secret }));
    await ap.getByRole("button", { name: t(loc0, "mfa.continue") }).click();
    await ap.waitForURL((u) => !u.pathname.includes("/mfa"), { timeout: 30_000 });
  } else if (ap.url().includes("/mfa")) {
    throw new Error("admin already has TOTP: clear user_totp on the local stack");
  }
  for (const loc of ["en", "te"] as const) {
    await ctx.addCookies([{ name: "nivasgo-admin-locale", value: loc, url: ADMIN }]);
    for (const w of [360, 390, 1366]) {
      await ap.setViewportSize({ width: w, height: 900 });
      await ap.goto(`${ADMIN}/photos`, { waitUntil: "networkidle" });
      await settle(ap);
      const sideways = await ap.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      console.log(`[admin photos] ${loc} ${w} sideways=${sideways}`);
      await ap.screenshot({
        path: `${out}after-photos-${loc}-${w}.png`,
        clip: { x: 0, y: 0, width: w, height: 1500 },
      });
    }
  }
  await ctx.close();
});
