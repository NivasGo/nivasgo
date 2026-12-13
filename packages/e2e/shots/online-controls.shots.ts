import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";
import { SEED_OWNER_PHONE, WEB_URL } from "../stack";
import { loginWithOtp, useEnglish } from "../tests/helpers";
import { useRateLimitReset } from "../tests/upi-helpers";

// Design 8 (Online payment controls) and screen 9's "Online payment for this owner" card (PR 209) as built, on the
// running local stack (`pnpm local:up`): an admin adds a city rule and an owner + Rent rule (reason required), checks
// What applies, sees the owner's card and the "can't approve your own change" refusal next to that change; the owner
// sees NivasGo's reason per payment type, the gateway's name and Call NivasGo support. Admin at 360, 390 and 1440;
// owner web at 360 and 390; English and Telugu. Real captures.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts online-controls.shots.ts

const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-14-online-controls/", import.meta.url),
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

const OPERATOR_ID = () =>
  sql(`SELECT o.id FROM operators o JOIN role_grants g ON g.operator_id = o.id
       JOIN users u ON u.id = g.user_id WHERE u.phone = '${SEED_OWNER_PHONE}' AND g.role = 'owner' LIMIT 1`);

test("online payment controls: rules, what applies, the owner's card and reasons", async ({
  browser,
}) => {
  const op = OPERATOR();
  const opId = OPERATOR_ID();
  // Start clean on the local stack: earlier runs' rules are ended (rules are only ever ended, never deleted).
  sql(`UPDATE payment_gateway_rules SET ended_at = now(), ended_by = created_by,
       end_reason = 'Shots run reset' WHERE ended_at IS NULL`);
  const controls = `${ADMIN}/finance?view=controls`;
  const { ctx, page } = await adminPage(browser);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(controls, { waitUntil: "networkidle" });
    const add = page.locator("form").filter({
      has: page.getByRole("button", { name: t("en", "admin.ctl.save") }),
    });
    // A preset (shown in the reader's language) with an optional note (shown as written).
    for (const [where, purpose, code, note] of [
      ["city:vijayawada", "", "gateway_kyc_pending", "Local bank accounts only"],
      [`op:${opId}`, "rent", "owner_asked", ""],
    ] as const) {
      await add.locator("select[name=where]").selectOption(where);
      await add.locator("select[name=purpose]").selectOption(purpose);
      await add.getByText(t("en", "admin.ctl.stop"), { exact: true }).click();
      await add.locator("select[name=reason_code]").selectOption(code);
      await add.getByLabel(t("en", "admin.ctl.note")).fill(note);
      await add.getByRole("button", { name: t("en", "admin.ctl.save") }).click();
      await settle(page);
    }
    await expect(page.locator("main [role=alert]")).toHaveCount(0);
    await eachView(
      ctx,
      page,
      `${controls}&operator=${opId}&purpose=rent`,
      "1-admin-controls",
      [360, 390, 1440],
      async (lang) => {
        await expect(page.getByTestId("what-applies")).toContainText(
          t(lang, "ruleReason.owner_asked"),
        );
      },
    );

    // Owner payment setup: the owner's card, and the refusal next to the change when the asker approves.
    const setup = `${ADMIN}/finance?view=accounts&q=${encodeURIComponent(op)}`;
    await ctx.addCookies([{ name: "nivasgo-admin-locale", value: "en", url: ADMIN }]);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(setup, { waitUntil: "networkidle" });
    const cancel = page.getByRole("button", { name: t("en", "admin.op.cancelChange") });
    if (await cancel.isVisible().catch(() => false)) {
      await cancel.click();
      await settle(page);
    }
    const block = page.locator("main li").filter({ hasText: op }).first();
    await block.locator("summary").first().click();
    await block.getByLabel(t("en", "admin.fin.accountId")).fill(`acc_P8tR2Wm5${Date.now() % 1000}`);
    await block.getByLabel(t("en", "admin.fin.last4")).fill("7788");
    await block.getByLabel(t("en", "admin.fin.accountStatus")).selectOption("active");
    await block.getByRole("button", { name: t("en", "admin.save") }).click();
    await page
      .getByRole("button", { name: t("en", "admin.op.approve") })
      .first()
      .click();
    const refusal = page.locator("main li [role=alert]").first();
    await expect(refusal).toBeVisible();
    await refusal.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await snap(page, "2-admin-cannot-approve-own-next-to-change-390-en", false);
    await eachView(ctx, page, setup, "3-admin-owner-setup", [360, 390, 1440], async () => {
      await expect(page.getByTestId("owner-applies").first()).toBeVisible();
    });

    // The owner: NivasGo's reason per payment type, the gateway's name, Call NivasGo support.
    for (const lang of LANGS)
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
          await expect(p.locator("#online-account")).not.toContainText("simulated");
          await expect(p.getByTestId("call-support")).toBeVisible();
          // Rent: the switch says Paused by NivasGo (locked), the reason in the owner's language under it.
          await expect(p.locator("#types")).toContainText(t(lang, "uo.ps.pausedByNivasGo"));
          await expect(p.locator("#types")).toContainText(t(lang, "ruleReason.owner_asked"));
          // As a person sees them: each part mid-screen, clear of the bottom bar.
          await p
            .getByTestId("call-support")
            .evaluate((el) => el.scrollIntoView({ block: "center" }));
          await snap(p, `4-owner-change-call-support-${width}-${lang}`, false);
          await p
            .locator("#types")
            .getByText(t(lang, "ruleReason.owner_asked"))
            .evaluate((el) => el.scrollIntoView({ block: "center" }));
          await snap(p, `5-owner-types-reason-${width}-${lang}`, false);
        } finally {
          await c.close();
        }
      }

    // Leave the owner's account as it was.
    await ctx.addCookies([{ name: "nivasgo-admin-locale", value: "en", url: ADMIN }]);
    await page.goto(setup, { waitUntil: "networkidle" });
    await page
      .getByRole("button", { name: t("en", "admin.op.cancelChange") })
      .first()
      .click();
    await settle(page);
  } finally {
    await ctx.close();
  }
});
