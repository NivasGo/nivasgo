import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";
import { SEED_OWNER_PHONE, WEB_URL, otpFromMailpit } from "../stack";
import { loginWithOtp, useEnglish } from "../tests/helpers";
import { acceptedBooking, api, ownerReceived, useRateLimitReset } from "../tests/upi-helpers";

// Designs 9 and 10 (#209) as built, on the running local stack (`pnpm local:up`): the admin asks to change the seed
// owner's online payment account (it waits), the owner's Payment settings card and Confirm with a code (code only),
// then an overdue UPI refund the owner never recorded, cleared by support, which records it. Admin at 360, 390 and
// 1440; owner web at 360 and 390; English and Telugu. Real captures; the 7 days pass on the stack's test clock. No
// screenshot is taken while a code is on screen.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts account-change.shots.ts

const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-13-account-change/", import.meta.url),
);
const ADMIN = process.env.E2E_ADMIN_URL ?? "http://127.0.0.1:3201";
const ADMIN_PHONE = "+919000019999";
const LANGS = ["en", "te"] as const;
type Lang = (typeof LANGS)[number];

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", "nivasgo-local-postgres-1", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", query],
    { encoding: "utf8" },
  ).trim();
}

function testClock(...args: string[]): string {
  return execFileSync(
    "docker",
    ["exec", "nivasgo-local-api-1", "python", "-m", "jobs.test_clock", ...args],
    {
      encoding: "utf8",
    },
  ).trim();
}

test.afterAll(() => {
  testClock("reset");
});
useRateLimitReset(() => sql("DELETE FROM rate_limit_events"));

const OPERATOR = () =>
  sql(`SELECT o.name FROM operators o JOIN role_grants g ON g.operator_id = o.id
       JOIN users u ON u.id = g.user_id WHERE u.phone = '${SEED_OWNER_PHONE}' AND g.role = 'owner' LIMIT 1`);

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function snap(page: Page, name: string, full = true): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  await settle(page);
  await page.screenshot({ path: `${outDir}${name}.png`, fullPage: full });
}

/** The local admin, with a fresh TOTP enrolment (local stack only; the secret is never printed). */
async function adminPage(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  for (const table of ["totp_recovery_codes", "user_totp"])
    sql(
      `DELETE FROM ${table} WHERE user_id = (SELECT id FROM users WHERE phone = '${ADMIN_PHONE}')`,
    );
  const ctx = await browser.newContext({ viewport: { width: 390, height: 900 } });
  await ctx.addCookies([{ name: "nivasgo-admin-locale", value: "en", url: ADMIN }]);
  const page = await ctx.newPage();
  sql("DELETE FROM rate_limit_events");
  await loginWithOtp(page, ADMIN, ADMIN_PHONE);
  await page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 30_000 });
  if (page.url().includes("/mfa/enroll")) {
    await page.getByRole("button", { name: t("en", "mfa.start") }).click();
    const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
    await page.getByLabel(t("en", "login.code")).fill(await generate({ secret }));
    await page.getByRole("button", { name: t("en", "mfa.continue") }).click();
    await page.waitForURL((u) => !u.pathname.includes("/mfa"), { timeout: 30_000 });
  }
  return { ctx, page };
}

/** Each size and language: 360/390 as phones, 1440 as a desk. */
async function eachView(
  ctx: BrowserContext,
  page: Page,
  url: string,
  name: string,
  widths: number[],
  ready: (lang: Lang) => Promise<void>,
): Promise<void> {
  for (const lang of LANGS) {
    await ctx.addCookies([{ name: "nivasgo-admin-locale", value: lang, url: ADMIN }]);
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(url, { waitUntil: "networkidle" });
      await ready(lang);
      await snap(page, `${name}-${w}-${lang}`);
    }
  }
}

test("admin asks to change the account; owner sees it and confirms with a code", async ({
  browser,
}) => {
  const op = OPERATOR();
  const url = `${ADMIN}/finance?view=accounts&q=${encodeURIComponent(op)}`;
  const { ctx, page } = await adminPage(browser);
  try {
    await page.goto(url, { waitUntil: "networkidle" });
    // Start clean: a change left waiting by an earlier run is cancelled the way an admin would.
    const cancel = page.getByRole("button", { name: t("en", "admin.op.cancelChange") });
    if (await cancel.isVisible().catch(() => false)) {
      await cancel.click();
      await settle(page);
    }
    const block = page.locator("main li").filter({ hasText: op }).first();
    await block.locator("summary").click();
    await block.getByLabel(t("en", "admin.fin.accountId")).fill(`acc_P8tR2Wm5${Date.now() % 1000}`);
    await block.getByLabel(t("en", "admin.fin.last4")).fill("7788");
    await block.getByLabel(t("en", "admin.fin.accountStatus")).selectOption("active");
    await block.getByRole("button", { name: t("en", "admin.save") }).click();
    await expect(page.getByText(t("en", "admin.op.pendTitle")).first()).toBeVisible();
    // The admin who asked cannot approve it: a second admin, or the owner's code.
    await page
      .getByRole("button", { name: t("en", "admin.op.approve") })
      .first()
      .click();
    await expect(page.locator("main [role=alert]").first()).toBeVisible();
    await snap(page, "1b-admin-cannot-approve-own-390-en", false);
    await eachView(
      ctx,
      page,
      url,
      "1-admin-owner-setup-waiting",
      [360, 390, 1440],
      async (lang) => {
        await expect(page.getByText(t(lang, "admin.op.pendTitle")).first()).toBeVisible();
      },
    );
  } finally {
    await ctx.close();
  }

  // English at 390 last: that run confirms, and the change is gone after it.
  for (const lang of ["te", "en"] as const)
    for (const width of [360, 390]) {
      const c = await browser.newContext({
        viewport: { width, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      await useEnglish(c);
      const p = await c.newPage();
      try {
        sql("DELETE FROM rate_limit_events");
        await loginWithOtp(p, WEB_URL, SEED_OWNER_PHONE);
        await c.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
        await p.goto(`${WEB_URL}/owner/payments/settings`, { waitUntil: "networkidle" });
        const card = p.locator("#online-account");
        await expect(card).toContainText(t(lang, "uo.ps.change.title"));
        const confirmBtn = card.getByRole("button", { name: t(lang, "uo.ps.change.confirm") });
        // As a person sees it: the button mid-screen, above the bottom bar.
        await confirmBtn.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await snap(p, `2-owner-settings-change-${width}-${lang}`, false);
        if (width === 390 && lang === "en") {
          await confirmBtn.click();
          const dialog = p.getByRole("dialog");
          // Code only: no password option, even for an owner with a password.
          await expect(
            dialog.getByRole("button", { name: t(lang, "password.useCurrent") }),
          ).toHaveCount(0);
          await snap(p, "3-owner-confirm-code-only-390-en", false);
          const since = new Date();
          await dialog.getByRole("button", { name: t(lang, "login.sendOtp") }).click();
          await dialog
            .getByLabel(t(lang, "login.code"))
            .fill(await otpFromMailpit(SEED_OWNER_PHONE, since));
          // The sixth digit sends the form; press Confirm only if it is still there.
          const confirmCode = dialog.getByRole("button", { name: t(lang, "reauth.confirm") });
          if (await confirmCode.isVisible().catch(() => false))
            await confirmCode.click().catch(() => undefined);
          await expect(card).toContainText(t(lang, "uo.ps.change.done"));
          await snap(p, "4-owner-confirmed-390-en", false);
        }
      } finally {
        await c.close();
      }
    }
});

test("overdue UPI refund never recorded: support clears it and it is recorded", async ({
  browser,
}) => {
  sql(`UPDATE upi_refund_escalations SET cleared_at = now(), clear_reason = 'Shots: start clean',
         cleared_by = (SELECT id FROM users WHERE phone = '${ADMIN_PHONE}') WHERE cleared_at IS NULL`);
  testClock("reset");
  const s = await acceptedBooking("Kiran");
  const o = await api<{ id: string; ref: string }>(
    "POST",
    `/v1/bookings/${s.bookingId}/pay-by-upi`,
    s.tenant,
  );
  await api("POST", "/v1/upi-payments/i-have-paid", s.tenant, { payment_id: o.id });
  await ownerReceived(s, o.id);
  await api("POST", `/v1/bookings/${s.bookingId}/cancel`, s.tenant, {
    reason_code: "plans_changed",
  });
  testClock("advance", "7.1");
  console.log(`[account-change] ${o.ref}: ${testClock("run", "upi_refund_followups")}`);

  const { ctx, page } = await adminPage(browser);
  try {
    const list = `${ADMIN}/bookings?view=refunds`;
    await eachView(ctx, page, list, "5-admin-upi-refunds", [360, 390, 1440], async (lang) => {
      await expect(
        page.getByText(t(lang, "admin.bk.refund.notRefunded")).filter({ visible: true }).first(),
      ).toBeVisible();
    });
    const id =
      sql(`SELECT e.id FROM upi_refund_escalations e JOIN payment_orders o ON o.id = e.payment_order_id
                    WHERE o.ref = '${o.ref}'`);
    await eachView(
      ctx,
      page,
      `${list}&clear=${id}`,
      "6-admin-clear-sheet",
      [390, 1440],
      async (lang) => {
        await expect(page.getByText(t(lang, "admin.bk.refund.clearRecords"))).toBeVisible();
      },
    );
    await ctx.addCookies([{ name: "nivasgo-admin-locale", value: "en", url: ADMIN }]);
    await page.goto(`${list}&clear=${id}`, { waitUntil: "networkidle" });
    await page
      .getByLabel(t("en", "admin.bk.refund.clearLabel"))
      .fill("Tenant confirmed on call: booking amount back on 11 Dec");
    await page.getByRole("button", { name: t("en", "admin.bk.refund.clear") }).click();
    await settle(page);
    const rf = sql(`SELECT r.ref FROM refunds r JOIN payment_orders o ON o.id = r.payment_order_id
                    WHERE o.ref = '${o.ref}' AND r.reason_code = 'support_recorded'`);
    expect(rf).toMatch(/^RF-/);
    await eachView(
      ctx,
      page,
      `${list}&state=cleared`,
      "7-admin-cleared-recorded",
      [390, 1440],
      async (lang) => {
        await expect(
          page
            .getByText(t(lang, "admin.bk.refund.bySupport", { ref: rf }))
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
      },
    );
  } finally {
    await ctx.close();
  }
});
