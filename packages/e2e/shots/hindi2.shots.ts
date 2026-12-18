import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL } from "../stack";
import { logIn } from "../tests/helpers";

// Hindi, part two, at 390 px against the local stack built from this branch (`node scripts/local-stack.mjs up`):
// owner Today (Noto Sans Devanagari, "बकाया किराया"), the move-in consent in Hindi, and the Hindi register and
// receipt PDFs (saved as PDFs; rendered to PNG afterwards).
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts hindi2.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-18-hindi-2/", import.meta.url));

test.setTimeout(300_000);
test.use({
  actionTimeout: 30_000,
  navigationTimeout: 90_000,
  viewport: { width: 390, height: 844 },
});

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(500);
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: `${outDir}${name}-390.png`, fullPage: true });
  console.log(name);
}

test("owner Today, consent and PDFs in Hindi", async ({ page }) => {
  await logIn(page, WEB_URL, SEED_OWNER_PHONE);
  await page.waitForURL(/\/owner/);
  await page.context().addCookies([{ name: "nivasgo-locale", value: "hi", url: WEB_URL }]);

  await page.goto(`${WEB_URL}/owner`);
  await shot(page, "hi-owner-today");

  await page.goto(`${WEB_URL}/owner/move-in`);
  const select = page
    .locator("select")
    .filter({ has: page.locator('option[value="hi"]') })
    .first();
  await expect(select).toBeVisible();
  await select.selectOption("hi");
  await select.scrollIntoViewIfNeeded();
  await shot(page, "hi-move-in-consent");

  await page.goto(`${WEB_URL}/owner/residents`);
  const href = await page
    .locator('a[href*="resident-register.pdf"][href*="language=hi"]')
    .first()
    .getAttribute("href");
  expect(href).toBeTruthy();
  const reg = await page.request.get(`${WEB_URL}${href}`);
  expect(reg.status()).toBe(200);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}hi-register.pdf`, await reg.body());
  const roll = await page.request.get(
    `${WEB_URL}${href!.replace("resident-register.pdf", "rent-roll.pdf")}`,
  );
  expect(roll.status()).toBe(200);
  writeFileSync(`${outDir}hi-rent-roll.pdf`, await roll.body());

  await page.goto(`${WEB_URL}/owner/payments`);
  const doc = await page.locator('a[href^="/owner/documents/"]').first().getAttribute("href");
  expect(doc, "a payment with a receipt").toBeTruthy();
  const receipt = await page.request.get(
    `${WEB_URL}${doc!.replace(/language=\w+/, "language=hi")}`,
  );
  expect(receipt.status()).toBe(200);
  writeFileSync(`${outDir}hi-receipt.pdf`, await receipt.body());
});
