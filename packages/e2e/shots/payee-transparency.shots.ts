import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type BrowserContext, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { logIn, useEnglish } from "../tests/helpers";
import { acceptedBooking, api, useRateLimitReset, type Setup } from "../tests/upi-helpers";

// Payee transparency (2026-12-22): "Owner: <name>" on the listing, request to book and booking page, and
// "Paying <owner> for <property>" on the payment screens, "Paid to ..." once paid. 390 px, fake E2E accounts
// only, English and Telugu (+ one Hindi). Run against `pnpm dev` (web 3100, API 8000):
//   $env:E2E_WEB_URL="http://localhost:3100"; $env:E2E_API_URL="http://localhost:8000"
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts payee-transparency.shots.ts
const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-22-payee-transparency/", import.meta.url),
);
test.setTimeout(400_000);
test.describe.configure({ mode: "serial" });

const sql = (query: string) =>
  execFileSync(
    "docker",
    ["exec", "nivasgo-db-1", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", query],
    { encoding: "utf8" },
  ).trim();
useRateLimitReset(() => sql("DELETE FROM rate_limit_events"));

async function look(page: Page, name: string, anchor: string | null) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  if (anchor) {
    const el = page.locator(anchor).first();
    await el.waitFor();
    await el.evaluate((e) => e.scrollIntoView({ block: "center" }));
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: `${outDir}${name}.jpg`, type: "jpeg", quality: 70 });
  console.log(name);
}

async function phone(browser: import("@playwright/test").Browser, lang: string) {
  const context: BrowserContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await useEnglish(context);
  return { context, page: await context.newPage(), lang };
}

let s: Setup;
test("setup an accepted booking", async () => {
  s = await acceptedBooking("Payee", 6);
  sql(
    "UPDATE operators SET legal_name = 'Sri Sai Hostels Pvt Ltd' WHERE name = 'Sri Sai Hostels' AND legal_name IS NULL",
  );
});

for (const lang of ["en", "te", "hi"] as const) {
  test(`screens ${lang}`, async ({ browser }) => {
    const { context, page } = await phone(browser, lang);
    try {
      sql("DELETE FROM rate_limit_events");
      await logIn(page, WEB_URL, s.phone);
      await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
      const mine = await api<{ items: { listing: { slug: string } }[] }>(
        "GET",
        "/v1/me/bookings",
        s.tenant,
      );
      const slug = mine.items[0]!.listing.slug;
      await page.goto(`${WEB_URL}/listing/${slug}`);
      await look(page, `${lang}-listing`, "[data-testid=payee-owner]");
      if (lang === "hi") return;
      await page.goto(`${WEB_URL}/listing/${slug}/request?type=book`);
      await look(page, `${lang}-request-to-book`, "[data-testid=payee-owner]");
      await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`);
      await look(page, `${lang}-booking`, "[data-testid=payee-owner]");
      await page.goto(`${WEB_URL}/payment/choose?booking=${s.bookingRef}`);
      await look(page, `${lang}-pay-choose`, "[data-testid=payee-paying]");
    } finally {
      await context.close();
    }
  });
}

test("pay by UPI and receipt", async ({ browser }) => {
  const { context, page } = await phone(browser, "en");
  try {
    sql("DELETE FROM rate_limit_events");
    await logIn(page, WEB_URL, s.phone);
    const upi = await api<{ ref: string }>(
      "POST",
      `/v1/bookings/${s.bookingId}/pay-by-upi`,
      s.tenant,
    );
    await page.goto(`${WEB_URL}/payment/upi/${upi.ref}`);
    await look(page, "en-pay-by-upi", "[data-testid=payee-paying]");
    for (const lang of ["te"]) {
      await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
      await page.goto(`${WEB_URL}/payment/upi/${upi.ref}`);
      await look(page, `${lang}-pay-by-upi`, "[data-testid=payee-paying]");
    }
  } finally {
    await context.close();
  }
});

test("paid: receipt line", async ({ browser }) => {
  const b = await acceptedBooking("Receipt", 6);
  const { context, page } = await phone(browser, "en");
  try {
    sql("DELETE FROM rate_limit_events");
    await logIn(page, WEB_URL, b.phone);
    const co = await api<{ reference: string }>(
      "POST",
      `/v1/bookings/${b.bookingId}/pay`,
      b.tenant,
    );
    await api("POST", `/v1/payments/simulated/${co.reference}/complete`, undefined, {
      outcome: "success",
    });
    for (const lang of ["en", "te"]) {
      await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
      await page.goto(`${WEB_URL}/payment/${co.reference}`);
      await look(page, `${lang}-paid-receipt`, "[data-testid=payee-paying]");
    }
  } finally {
    await context.close();
  }
});
