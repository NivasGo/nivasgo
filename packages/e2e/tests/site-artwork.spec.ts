import { expect, test } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits } from "../stack";
import { loginWithOtp, openOwnerPage, screenshot, useEnglish } from "./helpers";

// The owner-console pictures on /owners (apps/web/public/site/ci-owner-*.webp) are real screenshots of the
// console with the seeded demo data, taken here in CI (PLAYBOOK H1: `ci-` prefix). To refresh them, download
// the run's `ci-screenshots` artifact (site/ci-owner-*.png) and convert: scripts/site-artwork.py.
// 1200 × 750, the size the page shows them at (2x on a phone is not needed: they are illustrations).

const PLACE = "Sri Sai Ladies Hostel";
const SHOTS: { name: string; path: string }[] = [
  { name: "owner-dashboard", path: "/owner" },
  { name: "owner-beds", path: "/owner/beds" },
  { name: "owner-payments", path: "/owner/payments" },
  { name: "owner-residents", path: "/owner/residents" },
];

test("site artwork: the owner console with demo data", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1200, height: 750 } });
  await useEnglish(context);
  const page = await context.newPage();
  clearRateLimits();
  await loginWithOtp(page, WEB_URL, SEED_OWNER_PHONE);
  await expect(page).not.toHaveURL(/\/login/);
  for (const shot of SHOTS) {
    await openOwnerPage(page, shot.path, PLACE);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await screenshot(page, "site", shot.name, { png: true });
  }
  await context.close();
});
