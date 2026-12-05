import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { test, type Browser, type Page } from "@playwright/test";
import { generate } from "otplib";
import { ADMIN_URL, WEB_URL, randomPhone } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Visual QA set (CLAUDE.md: a report says what was seen on screen, at which sizes, with the paths): each
// page at six viewports, full page, PNG, into docs/qa/<QA_DATE>/<prefix>-<page>-<w>x<h>.png. Someone looks
// at every file and writes docs/qa/<QA_DATE>/REPORT.md. Against the running `pnpm local:up` stack:
//   $env:QA_DATE = "2026-12-05"; pnpm --filter @nivasgo/e2e shots qa.shots.ts
// QA_PREFIX (default local-fresh) and SHOT_SCREENS (comma-separated page names) narrow a retake;
// QA_WIDTHS (e.g. "390,768,1366,1920") picks sizes; QA_LANG=te shoots in Telugu; QA_DIR names the folder
// under docs/qa (default QA_DATE).

const date = process.env.QA_DATE ?? new Date().toISOString().slice(0, 10);
const prefix = process.env.QA_PREFIX ?? "local-fresh";
const only = (process.env.SHOT_SCREENS ?? "").split(",").filter(Boolean);
const lang = process.env.QA_LANG === "te" ? "te" : "en";
const widths = (process.env.QA_WIDTHS ?? "").split(",").filter(Boolean).map(Number);
const outDir = fileURLToPath(
  new URL(`../../../docs/qa/${process.env.QA_DIR ?? date}/`, import.meta.url),
);
mkdirSync(outDir, { recursive: true });
const SIZES: [number, number][] = (
  [
    [390, 844],
    [412, 915],
    [768, 1024],
    [1366, 768],
    [1536, 864],
    [1920, 1080],
  ] as [number, number][]
).filter(([w]) => widths.length === 0 || widths.includes(w));
const composeFile = fileURLToPath(
  new URL("../../../infra/docker-compose.railway.yml", import.meta.url),
);
const project = process.env.SHOT_COMPOSE_PROJECT ?? "nivasgo-local";
const want = (name: string) => only.length === 0 || only.includes(name);

async function shoot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 500) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 80));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
  // The Next.js dev-mode badge (when shooting a `next dev` server) is not part of the page.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.waitForTimeout(400);
  const { width = 0, height = 0 } = page.viewportSize() ?? {};
  await page.screenshot({
    path: `${outDir}${prefix}-${name}${lang === "te" ? "-te" : ""}-${width}x${height}.png`,
    type: "png",
    fullPage: true,
  });
}

async function newPage(browser: Browser, width: number, height: number): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    isMobile: phone,
    hasTouch: phone,
  });
  await useEnglish(context);
  if (lang === "te")
    await context.addCookies(
      [WEB_URL, ADMIN_URL].map((url) => ({ name: "nivasgo-locale", value: "te", url })),
    );
  return context.newPage();
}

type Screen = { name: string; open: (page: Page) => Promise<unknown> };

const publicScreens: Screen[] = [
  { name: "home", open: (p) => p.goto(`${WEB_URL}/`) },
  { name: "search", open: (p) => p.goto(`${WEB_URL}/search?city=hyderabad`) },
  {
    name: "search-filtered",
    open: (p) => p.goto(`${WEB_URL}/search?city=hyderabad&gender=girls&rent_max=9000&ac=1`),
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
    // The request-to-book form as a guest sees it (listing → Request to book → continue as a guest).
    name: "request-form",
    open: async (p) => {
      await p.goto(`${WEB_URL}/search?q=Gachibowli`);
      const href = await p.locator('a[href^="/listing/"]').first().getAttribute("href");
      await p.goto(`${WEB_URL}${href}/request?type=book`);
      await p.getByRole("button", { name: t(lang, "guest.continue") }).click();
      await p.getByLabel(t(lang, "signup.name")).waitFor();
    },
  },
  { name: "login", open: (p) => p.goto(`${WEB_URL}/login`) },
  { name: "signup", open: (p) => p.goto(`${WEB_URL}/signup`) },
  { name: "contact", open: (p) => p.goto(`${WEB_URL}/contact`) },
  { name: "help", open: (p) => p.goto(`${WEB_URL}/help`) },
  { name: "safety", open: (p) => p.goto(`${WEB_URL}/safety`) },
  { name: "legal-terms", open: (p) => p.goto(`${WEB_URL}/legal/terms`) },
];

for (const screen of publicScreens) {
  test(`qa public: ${screen.name}`, async ({ browser }) => {
    test.skip(!want(screen.name));
    for (const [width, height] of SIZES) {
      const page = await newPage(browser, width, height);
      await screen.open(page);
      await shoot(page, screen.name);
      await page.context().close();
    }
  });
}

// One login per console (codes and TOTP are single-use), then each size by resizing the same page.
test("qa owner console", async ({ browser }) => {
  const screens: Screen[] = [
    { name: "owner-dashboard", open: (p) => p.goto(`${WEB_URL}/owner`) },
    { name: "owner-listing-editor", open: (p) => p.goto(`${WEB_URL}/owner/listing`) },
  ].filter((s) => want(s.name));
  test.skip(screens.length === 0);
  const page = await newPage(browser, 1366, 768);
  await loginWithOtp(page, WEB_URL, "+919000010001");
  await page.waitForURL((u) => !u.pathname.endsWith("/login"));
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    for (const screen of screens) {
      await screen.open(page);
      await shoot(page, screen.name);
    }
  }
  await page.context().close();
});

test("qa admin console", async ({ browser }) => {
  test.skip(!want("admin-dashboard"));
  const phone = randomPhone(); // a throwaway local admin (scripts/bootstrap)
  execFileSync(
    "docker",
    ["compose", "-p", project, "-f", composeFile, "exec", "-T", "api", "python", "-m"].concat([
      "scripts.bootstrap",
      "--admin",
      "--owner",
      "QA Admin",
      "--phone",
      phone,
      "--language",
      "en",
    ]),
    { encoding: "utf8" },
  );
  const page = await newPage(browser, 1366, 768);
  await loginWithOtp(page, ADMIN_URL, phone);
  await page.waitForURL((u) => /\/(mfa\/enroll|dashboard)$/.test(u.pathname));
  if (page.url().endsWith("/mfa/enroll")) {
    await page.getByRole("button", { name: en("mfa.start") }).click();
    const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
    await page.getByLabel(en("login.code")).fill(await generate({ secret }));
    await page.getByRole("button", { name: en("mfa.confirm") }).click();
    await page.getByRole("button", { name: en("mfa.continue") }).click();
  }
  await page.waitForURL(`${ADMIN_URL}/dashboard`);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.goto(`${ADMIN_URL}/dashboard`);
    await shoot(page, "admin-dashboard");
  }
  await page.context().close();
});
