import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits, compose } from "../stack";
import { en, loginWithOtp, screenshot, useEnglish } from "./helpers";
import { t } from "@nivasgo/i18n";

// The owner's photo editor (web) and Check crops: docs/design/proposals/2026-12-09-photo-editor.

const photo = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../../docs/design/photos/${name}`, import.meta.url)));
const sql = (q: string) => compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qc", q);

async function ownerPage(
  browser: import("@playwright/test").Browser,
  viewport = { width: 1366, height: 900 },
) {
  const context = await browser.newContext({ viewport });
  await useEnglish(context);
  const page = await context.newPage();
  clearRateLimits();
  await loginWithOtp(page, WEB_URL, SEED_OWNER_PHONE);
  await expect(page).not.toHaveURL(/\/login/);
  return { page, context };
}

/** A large PNG made in the browser, to prove the upload is downscaled (its 4:3 crop to 2400 px wide). */
async function bigPng(page: Page, width: number, height: number): Promise<Buffer> {
  const b64 = await page.evaluate(
    ([w, h]) => {
      const c = document.createElement("canvas");
      c.width = w!;
      c.height = h!;
      const ctx = c.getContext("2d")!;
      const g = ctx.createLinearGradient(0, 0, w!, h!);
      g.addColorStop(0, "#c9b79c");
      g.addColorStop(1, "#4a5568");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w!, h!);
      return c.toDataURL("image/png").split(",")[1]!;
    },
    [width, height],
  );
  return Buffer.from(b64, "base64");
}

test("owner picks photos, edits the crop, saves, and they wait for review; the upload's 4:3 crop is at most 2400 px wide", async ({
  browser,
}) => {
  const { page, context } = await ownerPage(browser);
  const puts: Buffer[] = [];
  await page.route(
    (url) => url.port !== new URL(WEB_URL).port,
    async (route) => {
      const r = route.request();
      const body = r.method() === "PUT" ? r.postDataBuffer() : null;
      if (body) puts.push(body);
      await route.continue();
    },
  );
  await page.goto(`${WEB_URL}/owner/listing`, { waitUntil: "networkidle" });
  const waiting = page.getByText(new RegExp(`^(${en("photo.pending")}|${en("photo.scanning")})$`));
  const before = await waiting.count();

  await page.getByTestId("photo-input").setInputFiles([
    { name: "twin-beds.jpg", mimeType: "image/jpeg", buffer: photo("room-twin-beds.jpg") },
    { name: "big.png", mimeType: "image/png", buffer: await bigPng(page, 3600, 2400) },
  ]);
  const dialog = page.getByRole("dialog", { name: en("pe.title") });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("crop-stage")).toBeVisible();
  await expect(dialog.getByText(en("pe.count", { n: 1, total: 2 }))).toBeVisible();

  // Change the crop: zoom in, turn, tag it, make it the cover.
  const zoom = dialog.getByLabel(en("pe.zoom"));
  await zoom.fill("2");
  await expect(dialog.getByText("200%")).toBeVisible();
  await dialog.getByRole("button", { name: en("pe.rotate") }).click();
  await dialog.getByRole("button", { name: en("photo.label.bathroom"), exact: true }).click();
  await dialog.getByRole("button", { name: en("pe.autofix") }).click();
  await expect(dialog.getByRole("button", { name: en("pe.autofix") })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Zoomed in to 2x, the crop is under 1200 px wide: a plain-words warning, no pixel numbers, never blocking.
  // It shows twice: under the stage and right under the Zoom slider.
  const small = dialog.getByText(en("pe.warn.small")).first();
  await expect(small).toBeVisible();
  await expect(dialog.getByTestId("pe-zoom-warn")).toBeVisible();
  expect(await small.innerText()).not.toMatch(/\d/);

  await dialog.getByRole("button", { name: en("pe.save.all", { n: 2 }) }).click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
  await expect.poll(() => waiting.count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(before + 2);

  // The big 3600x2400 photo went up with its 4:3 crop (3200 wide) shrunk to 2400: 2700x1800.
  const sizes = await page.evaluate(
    async (blobs) => {
      const out: number[][] = [];
      for (const b of blobs) {
        const bmp = await createImageBitmap(new Blob([new Uint8Array(b)]));
        out.push([bmp.width, bmp.height]);
      }
      return out;
    },
    puts.map((b) => [...b]),
  );
  expect(sizes, "uploaded sizes").toContainEqual([2700, 1800]);
  expect(sizes.every(([w, h]) => Math.min(w!, (h! * 4) / 3) <= 2400)).toBe(true);
  await context.close();
});

test("Check crops and the editor at phone, tablet and desktop, in English and Telugu", async ({
  browser,
}) => {
  test.setTimeout(240_000); // two languages at three sizes
  const { page, context } = await ownerPage(browser);
  page.on("dialog", (d) => void d.accept()); // "Close without saving?" after a zoom
  await page.goto(`${WEB_URL}/owner/listing`, { waitUntil: "networkidle" });
  await page.getByTestId("photo-input").setInputFiles(
    ["room-twin-beds.jpg", "building-windows.jpg", "food-thali.jpg"].map((name) => ({
      name,
      mimeType: "image/jpeg",
      buffer: photo(name),
    })),
  );
  const dialog = page.getByRole("dialog", { name: en("pe.title") });
  await dialog.getByRole("button", { name: en("pe.save.all", { n: 3 }) }).click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });

  // Two photos look like the automatic crops of the backfill; one shows a rejected re-edit.
  sql(
    `UPDATE photos SET crop_checked = false WHERE id IN (SELECT id FROM photos WHERE master_key IS NOT NULL ORDER BY created_at DESC LIMIT 2)`,
  );
  sql(
    `UPDATE photos SET edit_rejection_reason = 'Too dark to see the room' WHERE id = (SELECT id FROM photos WHERE master_key IS NOT NULL ORDER BY created_at DESC OFFSET 2 LIMIT 1)`,
  );

  // A photo from before the editor has no master: shown as not editable, with the reason. It is the property's
  // oldest (seeded, approved, served from media_key). storage_key = NULL too: otherwise the worker's photo backfill
  // (a pass a minute, app/photo_backfill.py) gives it a master again during the test, and the reason disappears.
  sql(
    `UPDATE photos SET master_key = NULL, master_width = NULL, master_height = NULL, storage_key = NULL WHERE id = (SELECT id FROM photos WHERE master_key IS NOT NULL AND purpose = 'listing_photo' AND property_id = (SELECT property_id FROM photos WHERE master_key IS NOT NULL ORDER BY created_at DESC LIMIT 1) ORDER BY created_at ASC LIMIT 1)`,
  );

  for (const locale of ["en", "te"] as const) {
    await context.addCookies([{ name: "nivasgo-locale", value: locale, url: WEB_URL }]);
    for (const width of [390, 768, 1366]) {
      await page.setViewportSize({ width, height: width === 1366 ? 900 : 1000 });
      const tag = `${locale}-${width}`;
      const L = (key: Parameters<typeof t>[1], v?: Record<string, string | number>) =>
        t(locale, key, v);

      await page.goto(`${WEB_URL}/owner/listing`, { waitUntil: "networkidle" });
      await expect(page.getByText(L("pe.fit.title"))).toBeVisible();
      await expect(
        page.getByText(L("pe.reEditRejected", { reason: "Too dark to see the room" })),
      ).toBeVisible();
      // A seeded photo from before the editor says why it cannot be edited (never an error page).
      await expect(page.getByText(L("pe.notEditable.old")).first()).toBeVisible();
      await screenshot(page, "photo-editor", `listing-${tag}`);

      await page.getByRole("link", { name: L("pe.fit.cta") }).click();
      await expect(page.getByRole("heading", { name: L("pe.check.title") })).toBeVisible();
      // "Looks good" only on photos that are not checked yet; a checked photo has Checked and Adjust.
      const cards = page.locator("main li").filter({ has: page.locator("img") });
      await expect(cards.filter({ hasText: L("pe.check.done") }).first()).toBeVisible();
      expect(
        await cards
          .filter({ hasText: L("pe.check.done") })
          .getByRole("button", { name: L("pe.check.good") })
          .count(),
      ).toBe(0);
      expect(await page.getByRole("button", { name: L("pe.check.good") }).count()).toBeGreaterThan(
        0,
      );
      await screenshot(page, "photo-editor", `check-crops-${tag}`, { fullPage: true });

      await cards
        .first()
        .getByRole("button", { name: L("pe.check.adjust") })
        .click();
      const editor = page.getByRole("dialog", { name: L("pe.title") });
      await expect(editor.getByTestId("crop-stage")).toBeVisible();
      await expect(editor.getByTestId("crop-preview")).toBeVisible();
      await editor.getByLabel(L("pe.zoom")).fill("2.5");
      // Past 2x the crop is under 1200 px wide (a master's 4:3 crop is at most 2400 wide): the warning shows at the slider.
      await expect(editor.getByTestId("pe-zoom-warn")).toBeVisible();
      // 44 px touch targets, and nothing wider than the screen.
      for (const b of await editor.locator("button, input[type=range]").all()) {
        if (!(await b.isVisible())) continue;
        const box = await b.boundingBox();
        expect(box!.height, await b.innerText().catch(() => "")).toBeGreaterThanOrEqual(43.5);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      // Filling the slider scrolled the dialog past the photo: bring the crop box back into the shot.
      await editor.getByTestId("crop-stage").scrollIntoViewIfNeeded();
      await screenshot(page, "photo-editor", `editor-${tag}`);
      await editor.getByRole("button", { name: L("pe.close") }).click();
      await expect(editor).toBeHidden();
    }
  }

  // "Looks good" checks a photo in one tap.
  await context.addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);
  await page.goto(`${WEB_URL}/owner/listing/check-crops`, { waitUntil: "networkidle" });
  const done = page.getByText(en("pe.check.done"), { exact: false });
  const checkedBefore = await done.count();
  await page
    .getByRole("button", { name: en("pe.check.good") })
    .first()
    .click();
  await expect.poll(() => done.count()).toBeGreaterThan(checkedBefore);
  await context.close();
});
