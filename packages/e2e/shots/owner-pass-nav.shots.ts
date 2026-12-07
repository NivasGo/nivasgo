import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { test, type Page } from "@playwright/test";
import { API_URL, WEB_URL, clearRateLimits, otpFromMailpit, randomPhone } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Owner experience pass, navigation and Residents (Srini, 2026-12-07): the screens AFTER the change, as the seed
// owner of Ashoka Men's PG, against the running local stack (`pnpm local:up`). Real captures (docs/PLAYBOOK.md H1).
// First two new tenants each send a Request to book, so the Requests badge has something to count.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts owner-pass-nav.shots.ts

const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-07-owner-pass/after/", import.meta.url),
);
const OWNER = "+919000010001"; // Ramesh K., Sri Sai Hostels: runs Ashoka Men's PG (seed)
const PROPERTY = "Ashoka Men's PG";
const SIZES = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1366, height: 768 },
] as const;

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

async function api<T>(method: string, path: string, token?: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok)
    throw new Error(`${method} ${path}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}

async function apiLogin(phone: string, name?: string): Promise<string> {
  clearRateLimits();
  const since = new Date();
  await api("POST", "/v1/auth/otp/request", undefined, { phone });
  const code = await otpFromMailpit(phone, since);
  const r = await api<{ auth: { access_token: string } }>(
    "POST",
    "/v1/auth/otp/verify",
    undefined,
    {
      phone,
      code,
      client: "web",
      accept_terms: true,
      ...(name ? { profile: { name, purpose: "signup" } } : {}),
    },
  );
  return r.auth.access_token;
}

type MapRoom = {
  label: string;
  sharing: number;
  ac: boolean;
  attached_bath: boolean;
  monthly_rent_paise: number;
  beds: { status: string }[];
};

test("set up: two requests to book waiting at Ashoka Men's PG", async () => {
  const owner = await apiLogin(OWNER);
  const list = await api<{ id: string; name: string }[]>("GET", "/v1/properties", owner);
  const pid = list.find((p) => p.name === PROPERTY)!.id;
  const before = await api<{ waiting: number }>(
    "GET",
    `/v1/owner/requests/waiting?property_id=${pid}`,
    owner,
  );
  const moveIn = new Date(Date.now() + 6 * 86400_000).toISOString().slice(0, 10);
  const map = await api<{ rooms: MapRoom[] }>("GET", `/v1/properties/${pid}/bed-map`, owner);
  const room = map.rooms.find((r) => r.beds.some((b) => b.status === "available"));
  if (!room) throw new Error(`no available bed at ${PROPERTY}`);
  for (const name of ["Kiran Kumar", "Arjun Rao"].slice(0, Math.max(0, 2 - before.waiting))) {
    const token = await apiLogin(randomPhone(), name);
    await api("POST", "/v1/bookings", token, {
      property_id: pid,
      sharing: room.sharing,
      ac: room.ac,
      attached_bath: room.attached_bath,
      rent_paise: room.monthly_rent_paise,
      move_in_date: moveIn,
      stay_months: 6,
      occupation: "IT employee",
      share_consent: true,
    });
  }
  const after = await api<{ waiting: number }>(
    "GET",
    `/v1/owner/requests/waiting?property_id=${pid}`,
    owner,
  );
  console.log(`requests waiting at ${PROPERTY}: ${before.waiting} -> ${after.waiting}`);
});

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function language(page: Page, lang: "en" | "te"): Promise<void> {
  await page.context().addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
}

async function capture(page: Page, name: string, lang: string): Promise<void> {
  await settle(page);
  const w = page.viewportSize()?.width ?? 0;
  mkdirSync(outDir, { recursive: true });
  // The window as a person sees it (what is visible without scrolling).
  await page.screenshot({ path: `${outDir}local-fresh-after-${name}-${lang}-${w}.png` });
  console.log(`${name}-${lang}-${w}: ${page.url()}`);
}

async function shot(page: Page, path: string, name: string, lang: string): Promise<void> {
  await page.goto(`${WEB_URL}${path}`);
  await capture(page, name, lang);
}

test("owner console after the pass: Residents, Money, Staff & logins, sidebar, More", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await useEnglish(context);
  const page = await context.newPage();
  await loginWithOtp(page, WEB_URL, OWNER);
  await page.waitForURL(/\/owner/);
  await page.goto(`${WEB_URL}/owner`);
  const switcher = page.getByLabel(en("oc.switchProperty"));
  const value = await switcher.locator("option", { hasText: PROPERTY }).getAttribute("value");
  if (value && (await switcher.inputValue()) !== value) {
    await switcher.selectOption(value);
    await page.waitForLoadState("networkidle");
  }
  await context.clearCookies({ name: "nivasgo-owner-nav" });

  const screens: [string, string][] = [
    ["/owner/residents", "residents"],
    ["/owner/money", "money"],
    ["/owner/staff", "staff-logins"],
  ];
  for (const lang of ["en", "te"] as const) {
    await language(page, lang);
    for (const size of lang === "en" ? SIZES : [SIZES[0]]) {
      await page.setViewportSize(size);
      for (const [path, name] of screens) await shot(page, path, name, lang);
      if (size.width < 768) {
        await shot(page, "/owner", "today-header", lang);
        await shot(page, "/owner/more", "more", lang);
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await capture(page, "more-end", lang);
        // Residents: the cards with Call, WhatsApp and Record rent, then a search.
        await page.goto(`${WEB_URL}/owner/residents`);
        await page
          .locator("main ul li")
          .filter({ hasText: t(lang, "oc.res.call") })
          .first()
          .waitFor();
        await page.evaluate(() => window.scrollBy(0, 330));
        await capture(page, "residents-cards", lang);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.getByRole("searchbox").fill("Mahesh");
        await capture(page, "residents-search", lang);
        await shot(page, "/owner/staff#logins", "staff-logins-logins", lang);
      }
    }
  }
  // The tablet sidebar opened (names shown), on Residents with the Requests badge.
  await language(page, "en");
  await page.setViewportSize(SIZES[1]);
  await page.goto(`${WEB_URL}/owner/residents`);
  const toggle = page.locator("nav[data-open] button[aria-expanded]");
  await toggle.click();
  await capture(page, "sidebar-open", "en");
  await toggle.click(); // back to icons
});
