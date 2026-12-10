import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";
import { loginWithOtp as loginRaw } from "../tests/helpers";
import { t, type MessageKey } from "@nivasgo/i18n";

// Mobile verification of the photo-editor work (#169-#172) on a phone-width browser, 360 and 390, en and te:
// owner Today card -> Check crops -> editor (real drag, zoom, rotate, straighten, auto-fix, brightness), multi-photo
// Add photos (3600x2400 + tall portrait), admin approves the re-edit, tenant search / gallery / lightbox / shortlist.
// Evidence only, CI never runs it. Against the local stack (`pnpm local:up`):
//   $env:E2E_WEB_URL="http://localhost:3200"; $env:E2E_ADMIN_URL="http://127.0.0.1:3201"
//   $env:E2E_MAILPIT_URL="http://localhost:8225"; pnpm --filter @nivasgo/e2e shots mobile-verify.shots.ts
// Each screenshot also runs `audit`: sideways scroll, targets under 44 px, text under 13 px, elements past the
// right edge. Results go to docs/qa/2026-12-10-mobile-verify/web/audit.jsonl.
const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3200";
const ADMIN = process.env.E2E_ADMIN_URL ?? "http://127.0.0.1:3201";
const OWNER = "+919000010001";
const TENANT = "+919000019997";
const ADMIN_PHONE = "+919000019999";
const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-10-mobile-verify/web/", import.meta.url),
);
mkdirSync(outDir, { recursive: true });
const AUDIT = `${outDir}audit.jsonl`;
const WIDTHS = (process.env.WIDTHS ?? "360,390").split(",").map(Number);
const LOCALES = (process.env.LOCALES ?? "en,te").split(",") as ("en" | "te")[];
const ONLY = process.env.ONLY ?? "";

test.describe.configure({ mode: "serial" });
test.setTimeout(480_000);

type Loc = "en" | "te";
const L = (loc: Loc, key: MessageKey, v?: Record<string, string | number>) => t(loc, key, v);

async function settle(page: Page): Promise<void> {
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.7)));
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
}

async function audit(page: Page, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  const r = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vis = (e: Element) => {
      const b = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return b.width > 0 && b.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
    };
    const sel =
      "button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab]";
    const small: string[] = [];
    document.querySelectorAll(sel).forEach((e) => {
      if (!vis(e)) return;
      const b = e.getBoundingClientRect();
      if (
        b.height < 43.5 ||
        (b.width < 43.5 && !(e as HTMLInputElement).type?.match(/checkbox|radio/))
      ) {
        const txt = (
          (e as HTMLElement).innerText ||
          e.getAttribute("aria-label") ||
          e.getAttribute("placeholder") ||
          e.getAttribute("name") ||
          e.id ||
          e.tagName
        )
          .trim()
          .slice(0, 30);
        small.push(`${txt} ${Math.round(b.width)}x${Math.round(b.height)}`);
      }
    });
    const past: string[] = [];
    document.querySelectorAll("body *").forEach((e) => {
      if (!vis(e)) return;
      const b = e.getBoundingClientRect();
      if (b.right > vw + 1 && !e.closest("[data-scroll-x], .overflow-x-auto")) {
        past.push(
          `${e.tagName.toLowerCase()}.${String((e as HTMLElement).className).slice(0, 40)} right=${Math.round(b.right)}`,
        );
      }
    });
    const tiny = new Set<string>();
    document.querySelectorAll("body *").forEach((e) => {
      if (!vis(e) || !(e as HTMLElement).innerText || e.children.length) return;
      const fs = parseFloat(getComputedStyle(e).fontSize);
      if (fs < 12.9) tiny.add(`${(e as HTMLElement).innerText.trim().slice(0, 25)} ${fs}px`);
    });
    return {
      sideways: document.documentElement.scrollWidth > vw,
      scrollWidth: document.documentElement.scrollWidth,
      vw,
      small: small.slice(0, 12),
      past: past.slice(0, 6),
      tiny: [...tiny].slice(0, 6),
    };
  });
  appendFileSync(AUDIT, JSON.stringify({ name, ...r, ...extra }) + "\n");
}

async function shot(page: Page, name: string, opts: { full?: boolean } = {}): Promise<void> {
  await page.screenshot({ path: `${outDir}${name}.png`, fullPage: opts.full ?? false });
  await audit(page, name);
}

async function open(
  browser: import("@playwright/test").Browser,
  w: number,
): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({
    viewport: { width: w, height: 800 },
    hasTouch: true,
    isMobile: false,
    deviceScaleFactor: 2,
  });
  await context.addCookies([{ name: "nivasgo-locale", value: "en", url: WEB }]);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  return { page, context };
}

async function setLocale(context: BrowserContext, loc: Loc): Promise<void> {
  await context.addCookies([{ name: "nivasgo-locale", value: loc, url: WEB }]);
}

async function png(page: Page, w: number, h: number, hue: number): Promise<Buffer> {
  const b64 = await page.evaluate(
    ([W, H, HUE]) => {
      const c = document.createElement("canvas");
      c.width = W!;
      c.height = H!;
      const ctx = c.getContext("2d")!;
      const g = ctx.createLinearGradient(0, 0, W!, H!);
      g.addColorStop(0, `hsl(${HUE},50%,70%)`);
      g.addColorStop(1, `hsl(${HUE},40%,25%)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W!, H!);
      ctx.fillStyle = "#fff";
      ctx.font = `${Math.round(H! / 12)}px sans-serif`;
      for (let i = 1; i < 6; i++) ctx.fillText(`line ${i} ${W}x${H}`, W! / 10, (H! / 6) * i);
      ctx.strokeStyle = "#000";
      ctx.lineWidth = Math.round(H! / 150);
      ctx.strokeRect(W! / 10, H! / 10, (W! * 8) / 10, (H! * 8) / 10);
      return c.toDataURL("image/png").split(",")[1]!;
    },
    [w, h, hue],
  );
  return Buffer.from(b64, "base64");
}

/** The local stack limits login codes per number: clear the counters (local database only) before each login. */
function loginWithOtp(page: Page, base: string, phone: string): Promise<void> {
  execFileSync(
    "docker",
    [
      "exec",
      "nivasgo-local-postgres-1",
      "psql",
      "-U",
      "postgres",
      "-d",
      "nivasgo",
      "-qc",
      "DELETE FROM rate_limit_events",
    ],
    { stdio: "ignore" },
  );
  return loginRaw(page, base, phone);
}

const run = (n: string) => !ONLY || ONLY.split(",").includes(n);

// Owner: Today card, Check crops, the editor with real interaction.
for (const w of WIDTHS) {
  for (const loc of LOCALES) {
    const tag = `${loc}-${w}`;
    test(`owner ${tag}`, async ({ browser }) => {
      test.skip(!run("owner"));
      const { page, context } = await open(browser, w);
      await loginWithOtp(page, WEB, OWNER);
      await setLocale(context, loc);

      await page.goto(`${WEB}/owner`, { waitUntil: "networkidle" });
      const fit = page.getByRole("link", { name: L(loc, "pe.fit.cta") }).first();
      await expect(fit).toBeVisible();
      await fit.scrollIntoViewIfNeeded();
      await shot(page, `owner-today-fitted-${tag}`);

      await fit.click();
      await expect(page.getByRole("heading", { name: L(loc, "pe.check.title") })).toBeVisible();
      await settle(page);
      await shot(page, `owner-check-crops-${tag}`);
      await shot(page, `owner-check-crops-full-${tag}`, { full: true });

      // Adjust the first unchecked photo.
      await page
        .getByRole("button", { name: L(loc, "pe.check.adjust") })
        .first()
        .click();
      const dlg = page.getByRole("dialog", { name: L(loc, "pe.title") });
      const stage = dlg.getByTestId("crop-stage");
      await expect(stage).toBeVisible();
      await page.waitForTimeout(500);
      await shot(page, `owner-editor-open-${tag}`);

      // Real drag on the fixed frame: the photo follows the finger behind it.
      const frame = dlg.getByRole("group", { name: L(loc, "pe.crop.frame") });
      const img = stage.locator("img").first();
      const fb = (await frame.boundingBox())!;
      const sb = (await stage.boundingBox())!;
      await dlg.getByLabel(L(loc, "pe.zoom")).fill("1.6");
      const before = (await img.boundingBox())!;
      await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
      await page.mouse.down();
      await page.mouse.move(fb.x + fb.width / 2 + 40, fb.y + fb.height / 2 + 30, { steps: 8 });
      await page.mouse.up();
      const after = (await img.boundingBox())!;
      const fa = (await frame.boundingBox())!;
      appendFileSync(
        AUDIT,
        JSON.stringify({
          name: `drag-${tag}`,
          photoMoved: [after.x - before.x, after.y - before.y],
          frameMoved: [fa.x - fb.x, fa.y - fb.y],
          stage: [sb.width, sb.height],
        }) + "\n",
      );
      await shot(page, `owner-editor-dragged-${tag}`);

      await dlg.getByLabel(L(loc, "pe.zoom")).fill("2");
      await shot(page, `owner-editor-zoom-${tag}`);
      await dlg.getByRole("button", { name: L(loc, "pe.rotate") }).click();
      await page.waitForTimeout(300);
      await shot(page, `owner-editor-rotated-${tag}`);
      await dlg.getByLabel(L(loc, "pe.straighten")).fill("5");
      await shot(page, `owner-editor-straighten-${tag}`);
      const af = dlg.getByRole("button", { name: L(loc, "pe.autofix") });
      await af.scrollIntoViewIfNeeded();
      await af.click();
      await dlg.getByLabel(L(loc, "pe.brightness")).fill("30");
      await shot(page, `owner-editor-adjust-${tag}`);
      await dlg
        .getByRole("button", { name: L(loc, "photo.label.bathroom"), exact: true })
        .scrollIntoViewIfNeeded();
      await shot(page, `owner-editor-tag-${tag}`);
      await dlg
        .locator(".overflow-y-auto")
        .first()
        .evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await page.waitForTimeout(200);
      await shot(page, `owner-editor-bottom-${tag}`);
      // Is the Save button reachable and not hidden?
      const save = dlg.getByRole("button", {
        name: new RegExp(L(loc, "pe.save.one").replace(/[()]/g, "\\$&")),
      });
      const sbx = await save.boundingBox();
      appendFileSync(AUDIT, JSON.stringify({ name: `save-btn-${tag}`, box: sbx, vh: 800 }) + "\n");

      // Close asks first.
      page.once("dialog", (d) => void d.accept());
      await dlg
        .getByRole("button", { name: L(loc, "pe.close") })
        .first()
        .click();
      await expect(dlg).toBeHidden({ timeout: 10_000 });
      await context.close();
    });
  }
}

// Owner: Add photos with a 3600x2400 and a tall portrait, switch between them, save.
for (const w of WIDTHS) {
  for (const loc of LOCALES) {
    const tag = `${loc}-${w}`;
    test(`owner add photos ${tag}`, async ({ browser }) => {
      test.skip(!run("add"));
      const { page, context } = await open(browser, w);
      await loginWithOtp(page, WEB, OWNER);
      await setLocale(context, loc);
      await page.goto(`${WEB}/owner/listing`, { waitUntil: "networkidle" });
      await settle(page);
      await shot(page, `owner-listing-before-${tag}`);
      const big = await png(page, 3600, 2400, 30);
      const tall = await png(page, 1200, 2400, 200);
      await page.getByTestId("photo-input").setInputFiles([
        { name: "big.png", mimeType: "image/png", buffer: big },
        { name: "tall.png", mimeType: "image/png", buffer: tall },
      ]);
      const dlg = page.getByRole("dialog", { name: L(loc, "pe.title") });
      await expect(dlg.getByTestId("crop-stage")).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(600);
      await shot(page, `owner-add-1-big-${tag}`);
      await dlg.getByLabel(L(loc, "pe.zoom")).fill("1.5");
      // Second photo.
      await dlg.getByRole("button", { name: L(loc, "pe.count", { n: 2, total: 2 }) }).click();
      await page.waitForTimeout(600);
      await shot(page, `owner-add-2-tall-${tag}`);
      // Back to the first: the zoom is kept.
      await dlg.getByRole("button", { name: L(loc, "pe.count", { n: 1, total: 2 }) }).click();
      await page.waitForTimeout(400);
      const zv = await dlg.getByLabel(L(loc, "pe.zoom")).inputValue();
      appendFileSync(AUDIT, JSON.stringify({ name: `zoom-kept-${tag}`, zoom: zv }) + "\n");
      await shot(page, `owner-add-3-back-${tag}`);
      await dlg
        .getByRole("button", { name: L(loc, "pe.save.all", { n: 2 }) })
        .scrollIntoViewIfNeeded();
      await shot(page, `owner-add-4-save-${tag}`);
      await dlg.getByRole("button", { name: L(loc, "pe.save.all", { n: 2 }) }).click();
      await expect(dlg).toBeHidden({ timeout: 90_000 });
      await settle(page);
      await shot(page, `owner-add-5-listing-after-${tag}`);
      await context.close();
    });
  }
}

// Owner saves a re-edit; admin approves it.
test("re-edit and admin approval", async ({ browser }) => {
  test.skip(!run("admin"));
  const w = 390;
  const loc: Loc = "en";
  const { page, context } = await open(browser, w);
  await loginWithOtp(page, WEB, OWNER);
  await page.goto(`${WEB}/owner/listing/check-crops`, { waitUntil: "networkidle" });
  await page
    .locator("main li")
    .filter({ has: page.getByRole("button", { name: L(loc, "pe.check.good") }) })
    .getByRole("button", { name: L(loc, "pe.check.adjust") })
    .first()
    .click();
  const dlg = page.getByRole("dialog", { name: L(loc, "pe.title") });
  await expect(dlg.getByTestId("crop-stage")).toBeVisible();
  await dlg.getByLabel(L(loc, "pe.brightness")).fill("20");
  await dlg.getByRole("button", { name: L(loc, "pe.save.one") }).click();
  await expect(dlg).toBeHidden({ timeout: 60_000 });
  await page.goto(`${WEB}/owner/listing`, { waitUntil: "networkidle" });
  await settle(page);
  await shot(page, `owner-reedit-waiting-${loc}-${w}`);
  await context.close();

  // Admin console (own host and cookies).
  const ctx = await browser.newContext({
    viewport: { width: w, height: 800 },
    deviceScaleFactor: 2,
  });
  await ctx.addCookies([{ name: "nivasgo-locale", value: "en", url: ADMIN }]);
  const ap = await ctx.newPage();
  ap.setDefaultTimeout(30_000);
  await loginWithOtp(ap, ADMIN, ADMIN_PHONE);
  await ap.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 30_000 });
  appendFileSync(
    AUDIT,
    JSON.stringify({ name: "admin-after-login", path: new URL(ap.url()).pathname }) + "\n",
  );
  if (ap.url().includes("/mfa/enroll")) {
    await ap.getByRole("button", { name: L("en", "mfa.start") }).click();
    const secret = (await ap.locator("code").first().innerText()).replace(/\s/g, "");
    writeFileSync(`${outDir}../.totp-secret.tmp`, secret);
    await ap.getByLabel(L("en", "login.code")).fill(await generate({ secret }));
    await ap.getByRole("button", { name: L("en", "mfa.continue") }).click();
  } else if (ap.url().includes("/mfa")) {
    throw new Error("admin already has TOTP: supply the secret");
  }
  await ap.goto(`${ADMIN}/photos`, { waitUntil: "networkidle" });
  await shot(ap, `admin-photos-${loc}-${w}`);
  await shot(ap, `admin-photos-full-${loc}-${w}`, { full: true });
  await ap
    .getByRole("button", { name: L("en", "approve") })
    .first()
    .click();
  await ap.waitForLoadState("networkidle");
  await shot(ap, `admin-photos-approved-${loc}-${w}`);
  await ctx.close();
});

// Tenant: search 4:3, listing gallery + lightbox, shortlist.
for (const w of WIDTHS) {
  for (const loc of LOCALES) {
    const tag = `${loc}-${w}`;
    test(`tenant ${tag}`, async ({ browser }) => {
      test.skip(!run("tenant"));
      const { page, context } = await open(browser, w);
      await setLocale(context, loc);
      await page.goto(`${WEB}/search?city=hyderabad`, { waitUntil: "networkidle" });
      await settle(page);
      await shot(page, `tenant-search-${tag}`);
      // Every card photo is 4:3 and loads.
      const ratios = await page.locator('a[href^="/listing/"] img').evaluateAll((els) =>
        (els as HTMLImageElement[]).map((e) => {
          const b = e.getBoundingClientRect();
          return { r: +(b.width / b.height).toFixed(2), ok: e.complete && e.naturalWidth > 0 };
        }),
      );
      appendFileSync(
        AUDIT,
        JSON.stringify({ name: `ratios-${tag}`, ratios: ratios.slice(0, 8) }) + "\n",
      );
      const href = await page.locator('a[href^="/listing/"]').first().getAttribute("href");
      await page.goto(`${WEB}${href}`, { waitUntil: "networkidle" });
      await settle(page);
      await shot(page, `tenant-listing-${tag}`);
      await shot(page, `tenant-listing-full-${tag}`, { full: true });
      // Open the first photo (lightbox).
      const first = page.locator("main img").first();
      await first.click().catch(() => undefined);
      await page.waitForTimeout(600);
      await shot(page, `tenant-lightbox-${tag}`);
      await page
        .locator("dialog[open] ul")
        .evaluate((el) => el.parentElement?.scrollTo(0, el.scrollHeight));
      await page.waitForTimeout(300);
      await shot(page, `tenant-lightbox-end-${tag}`);
      await page.keyboard.press("Escape");
      await context.close();
    });
  }
}

test("tenant shortlist and bookings", async ({ browser }) => {
  test.skip(!run("tenant2"));
  for (const w of WIDTHS) {
    for (const loc of LOCALES) {
      const tag = `${loc}-${w}`;
      const { page, context } = await open(browser, w);
      await loginWithOtp(page, WEB, TENANT);
      await setLocale(context, loc);
      await page.goto(`${WEB}/search?city=hyderabad`, { waitUntil: "networkidle" });
      // Save one listing first, so the shortlist shows a 4:3 card. aria-label is "Add <name> to shortlist".
      const save = page.locator('button[aria-pressed="false"][title]').first();
      if (await save.count()) await save.click();
      await page.waitForTimeout(800);
      await page.goto(`${WEB}/shortlist`, { waitUntil: "networkidle" });
      await settle(page);
      await shot(page, `tenant-shortlist-${tag}`);
      await page.goto(`${WEB}/bookings`, { waitUntil: "networkidle" });
      await settle(page);
      await shot(page, `tenant-bookings-${tag}`);
      await context.close();
    }
  }
});
