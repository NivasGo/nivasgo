import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { generate } from "otplib";
import { ADMIN_URL, WEB_URL, randomPhone } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Evidence screenshots for PR descriptions (docs/PLAYBOOK.md H1): each screen at 1440 px and 390 px.
// SHOT_PREFIX names the set (local-fresh-before / local-fresh-after); SHOT_SCREENS limits it to a
// comma-separated list of screen names. SHOT_SIZES (e.g. "1366x768,390x844") shoots the public screens at
// those exact viewports instead, first screen only (what fits on the screen), named <screen>-<w>x<h>.
// See playwright.shots.config.ts.

const prefix = process.env.SHOT_PREFIX ?? "local-fresh";
const only = (process.env.SHOT_SCREENS ?? "").split(",").filter(Boolean);
const outDir = fileURLToPath(new URL("../../../.shots/", import.meta.url));
mkdirSync(outDir, { recursive: true });
const WIDTHS = [1440, 390] as const;
const SIZES = (process.env.SHOT_SIZES ?? "")
  .split(",")
  .filter(Boolean)
  .map((s) => s.split("x").map(Number) as [number, number]);

const composeFile =
  process.env.SHOT_COMPOSE_FILE ??
  fileURLToPath(new URL("../../../infra/docker-compose.railway.yml", import.meta.url));
const project = process.env.SHOT_COMPOSE_PROJECT ?? "nivasgo-local";

async function shoot(page: Page, name: string, viewportOnly = false): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  // Lazy images below the fold: scroll through once so the full-page shot has them.
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(300);
  const { width = 0, height = 0 } = page.viewportSize() ?? {};
  await page.screenshot({
    path: `${outDir}${prefix}-${name}-${viewportOnly ? `${width}x${height}` : width}.jpg`,
    type: "jpeg",
    quality: 72,
    fullPage: !viewportOnly,
  });
}

async function newPage(browser: Browser, width: number, height?: number): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width, height: height ?? (width > 600 ? 900 : 844) },
    deviceScaleFactor: 1,
    isMobile: width < 600,
    hasTouch: width < 600,
  });
  await useEnglish(context);
  return context.newPage();
}

const want = (name: string) => only.length === 0 || only.includes(name);

type Screen = { name: string; open: (page: Page) => Promise<void> };

const publicScreens: Screen[] = [
  { name: "home", open: (p) => p.goto(`${WEB_URL}/`).then(() => undefined) },
  { name: "search", open: (p) => p.goto(`${WEB_URL}/search?q=Madhapur`).then(() => undefined) },
  { name: "safety", open: (p) => p.goto(`${WEB_URL}/safety`).then(() => undefined) },
  { name: "owners", open: (p) => p.goto(`${WEB_URL}/owners`).then(() => undefined) },
  {
    name: "owners-pricing",
    open: (p) => p.goto(`${WEB_URL}/owners/pricing`).then(() => undefined),
  },
  { name: "owner-app-page", open: (p) => p.goto(`${WEB_URL}/app`).then(() => undefined) },
  { name: "legal-terms", open: (p) => p.goto(`${WEB_URL}/legal/terms`).then(() => undefined) },
  { name: "grievance", open: (p) => p.goto(`${WEB_URL}/legal/grievance`).then(() => undefined) },
  { name: "transparency", open: (p) => p.goto(`${WEB_URL}/transparency`).then(() => undefined) },
  { name: "contact", open: (p) => p.goto(`${WEB_URL}/contact`).then(() => undefined) },
  { name: "help-centre", open: (p) => p.goto(`${WEB_URL}/help`).then(() => undefined) },
  {
    name: "help-article",
    open: (p) => p.goto(`${WEB_URL}/help/booking-amount`).then(() => undefined),
  },
  { name: "not-found", open: (p) => p.goto(`${WEB_URL}/no-such-page`).then(() => undefined) },
  // With the local API stopped (docker stop nivasgo-local-api-1): a listing page shows the error boundary.
  {
    name: "error",
    open: (p) => p.goto(`${WEB_URL}/listing/uncached-${Date.now()}`).then(() => undefined),
  },
  {
    name: "listing",
    open: async (p) => {
      await p.goto(`${WEB_URL}/search?q=Gachibowli`);
      const href = await p.locator('a[href^="/listing/"]').first().getAttribute("href");
      await p.goto(`${WEB_URL}${href}`);
    },
  },
  {
    // The phone menu sheet at 390, the language menu at 1440.
    name: "header-open",
    open: async (p) => {
      await p.goto(`${WEB_URL}/`);
      const phone = (p.viewportSize()?.width ?? 0) < 1024;
      await p
        .getByRole("button", {
          name: phone ? en("header.menu") : new RegExp(en("language.switch")),
        })
        .first()
        .click();
    },
  },
  {
    name: "signup-form",
    open: async (p) => {
      await p.goto(`${WEB_URL}/signup`);
      await p.getByRole("button", { name: en("auth.choose.owner") }).click();
    },
  },
  {
    name: "search-filtered",
    open: (p) =>
      p
        .goto(`${WEB_URL}/search?city=hyderabad&kind=hostel&gender=girls&rent_max=9000&ac=1`)
        .then(() => undefined),
  },
  { name: "help", open: (p) => p.goto(`${WEB_URL}/help`).then(() => undefined) },
  { name: "hostels", open: (p) => p.goto(`${WEB_URL}/hostels/hyderabad`).then(() => undefined) },
  { name: "places", open: (p) => p.goto(`${WEB_URL}/places/hyderabad`).then(() => undefined) },
  { name: "login", open: (p) => p.goto(`${WEB_URL}/login`).then(() => undefined) },
  { name: "signup", open: (p) => p.goto(`${WEB_URL}/signup`).then(() => undefined) },
  { name: "owner-signup", open: (p) => p.goto(`${WEB_URL}/owner/signup`).then(() => undefined) },
  { name: "admin-login", open: (p) => p.goto(`${ADMIN_URL}/login`).then(() => undefined) },
];

for (const screen of publicScreens) {
  test(`public: ${screen.name}`, async ({ browser }) => {
    test.skip(!want(screen.name));
    if (SIZES.length) {
      for (const [width, height] of SIZES) {
        const page = await newPage(browser, width, height);
        await screen.open(page);
        await shoot(page, screen.name, true);
        if (process.env.SHOT_FULL) await shoot(page, `${screen.name}-full`, false);
        await page.context().close();
      }
      return;
    }
    for (const width of WIDTHS) {
      const page = await newPage(browser, width);
      await screen.open(page);
      await shoot(page, screen.name);
      await page.context().close();
    }
  });
}

const ownerScreens: Screen[] = [
  { name: "owner-dashboard", open: (p) => p.goto(`${WEB_URL}/owner`).then(() => undefined) },
  { name: "owner-beds", open: (p) => p.goto(`${WEB_URL}/owner/beds`).then(() => undefined) },
  {
    name: "owner-residents",
    open: (p) => p.goto(`${WEB_URL}/owner/residents`).then(() => undefined),
  },
  {
    name: "owner-listing",
    open: (p) => p.goto(`${WEB_URL}/owner/listing`).then(() => undefined),
  },
  {
    name: "owner-payments",
    open: (p) => p.goto(`${WEB_URL}/owner/payments`).then(() => undefined),
  },
];

test("owner console", async ({ browser }) => {
  const screens = ownerScreens.filter((s) => want(s.name));
  test.skip(screens.length === 0);
  for (const width of WIDTHS) {
    const page = await newPage(browser, width);
    await loginWithOtp(page, WEB_URL, "+919000010001");
    await page.waitForURL((u) => !u.pathname.endsWith("/login"));
    for (const screen of screens) {
      await screen.open(page);
      await shoot(page, screen.name);
    }
    await page.context().close();
  }
});

const adminScreens: Screen[] = [
  { name: "admin-dashboard", open: (p) => p.goto(`${ADMIN_URL}/dashboard`).then(() => undefined) },
  {
    name: "admin-verification",
    open: (p) => p.goto(`${ADMIN_URL}/verification`).then(() => undefined),
  },
  { name: "admin-listings", open: (p) => p.goto(`${ADMIN_URL}/listings`).then(() => undefined) },
  { name: "admin-support", open: (p) => p.goto(`${ADMIN_URL}/support`).then(() => undefined) },
];

test("admin console", async ({ browser }) => {
  const screens = adminScreens.filter((s) => want(s.name));
  test.skip(screens.length === 0);
  // A throwaway local admin (scripts/bootstrap), enrolled in TOTP by the script itself.
  const phone = randomPhone();
  execFileSync(
    "docker",
    ["compose", "-p", project, "-f", composeFile, "exec", "-T", "api", "python", "-m"].concat([
      "scripts.bootstrap",
      "--admin",
      "--owner",
      "Shots Admin",
      "--phone",
      phone,
      "--language",
      "en",
    ]),
    { encoding: "utf8" },
  );
  // One login (a TOTP code works once), then each width by resizing the same page.
  const page = await newPage(browser, WIDTHS[0]);
  await loginWithOtp(page, ADMIN_URL, phone);
  await page.waitForURL((u) => /\/(mfa\/enroll|dashboard)$/.test(u.pathname));
  if (page.url().endsWith("/mfa/enroll")) {
    const code = page.getByLabel(en("login.code"));
    await page.getByRole("button", { name: en("mfa.start") }).click();
    const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
    await code.fill(await generate({ secret }));
    await page.getByRole("button", { name: en("mfa.confirm") }).click();
    await page.getByRole("button", { name: en("mfa.continue") }).click();
  }
  await page.waitForURL(`${ADMIN_URL}/dashboard`);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width > 600 ? 900 : 844 });
    for (const screen of screens) {
      await screen.open(page);
      await shoot(page, screen.name);
    }
  }
  await page.context().close();
});

// Every email template as Mailpit shows it (sent by .shots/email_preview.py to preview@nivasgo.local).
test("emails", async ({ browser }) => {
  test.skip(!want("emails"));
  const mailpit = process.env.E2E_MAILPIT_URL ?? "http://localhost:8225";
  const list = (await (
    await fetch(`${mailpit}/api/v1/search?query=to:preview@nivasgo.local&limit=200`)
  ).json()) as {
    messages: { ID: string; Subject: string }[];
  };
  const page = await (
    await browser.newContext({ viewport: { width: 640, height: 900 } })
  ).newPage();
  const seen = new Set<string>();
  for (const m of list.messages) {
    const key = m.Subject.split(" · ")[0]!.replace(/[^a-z0-9_.-]/gi, "");
    if (seen.has(key)) continue;
    seen.add(key);
    await page.goto(`${mailpit}/view/${m.ID}.html`);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    const images = await page.evaluate(async () => {
      await Promise.all(
        [...document.images].map((i) =>
          i.complete ? null : new Promise((r) => (i.onload = i.onerror = r)),
        ),
      );
      return [...document.images].map((i) => `${i.src} ${i.naturalWidth}`);
    });
    if (seen.size === 0) console.log("email images:", images.join(", "));
    await page.screenshot({
      path: `${outDir}${prefix}-email-${key}.jpg`,
      type: "jpeg",
      quality: 72,
      fullPage: true,
    });
  }
  expect(seen.size).toBeGreaterThan(60);
});
