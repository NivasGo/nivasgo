import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { expect, test, type Page } from "@playwright/test";
import { MAILPIT_URL, SEED_OWNER_PHONE, WEB_URL } from "../stack";
import { logIn, useEnglish } from "../tests/helpers";

// Payout account change confirmed by an emailed link (SMS codes off) and admin Find a person by email, as built, on
// the running local stack (`pnpm local:up`): web 390 and admin 390, English and Telugu. The link's token is never
// printed or shown on a screenshot (it is only in the email button's address).
//   $env:E2E_WEB_URL="http://localhost:3200"; $env:E2E_ADMIN_URL="http://localhost:3201";
//   $env:E2E_MAILPIT_URL="http://localhost:8225"
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts payout-confirm-email.shots.ts

const payoutDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-17-payout-confirm/", import.meta.url),
);
const findDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-17-admin-find-email/", import.meta.url),
);
const ADMIN = process.env.E2E_ADMIN_URL ?? "http://127.0.0.1:3201";
const SUPPORT_PHONE = "+919000019994";
const TENANT_EMAIL = "demo9000019997@example.com";
const OWNER_EMAIL = "demo9000010001@example.com";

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

async function snap(page: Page, dir: string, name: string, full = false): Promise<void> {
  mkdirSync(dir, { recursive: true });
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${dir}${name}.png`, fullPage: full });
}

/** A fresh waiting change for the seed owner's business, asked by the seed platform admin. */
function waitingChange(): void {
  const op = `(SELECT g.operator_id FROM role_grants g JOIN users u ON u.id = g.user_id
               WHERE u.phone = '${SEED_OWNER_PHONE}' AND g.role = 'owner' AND g.revoked_at IS NULL LIMIT 1)`;
  const admin = "(SELECT id FROM users WHERE phone = '+919000019999')";
  sql(`UPDATE payment_account_changes SET state = 'cancelled', decided_how = 'cancelled', decided_by = ${admin},
       decided_at = now() WHERE state = 'waiting' AND operator_id = ${op}`);
  sql(`INSERT INTO payment_account_changes (operator_id, provider, provider_account_id, bank_last4, status,
       requested_by) VALUES (${op}, 'razorpay', 'acc_P8tR2Wm5${Date.now() % 1000}', '7788', 'active', ${admin})`);
}

/** The newest confirm-link email to the owner since `since`: its Mailpit id and the link (kept, never printed). */
async function confirmEmail(since: Date): Promise<{ id: string; link: string }> {
  for (let i = 0; i < 60; i++) {
    const list = (await (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=20`)).json()) as {
      messages: { ID: string; Created: string; To: { Address: string }[] }[];
    };
    const hit = list.messages.find(
      (m) =>
        m.To.some((x) => x.Address === OWNER_EMAIL) &&
        new Date(m.Created).getTime() >= since.getTime() - 1000,
    );
    if (hit) {
      const msg = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${hit.ID}`)).json()) as {
        Text: string;
      };
      const link = /(https?:\/\/\S+\/owner\/payments\/confirm-change\?token=[A-Za-z0-9_-]+)/.exec(
        msg.Text,
      )?.[1];
      if (link) return { id: hit.ID, link: link.replace(/^https?:\/\/[^/]+/, WEB_URL) };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("No confirm-link email in Mailpit within 30s (is the worker running?)");
}

test("owner asks for a confirm link and confirms on the page it opens", async ({ browser }) => {
  // Telugu first (stops at the confirm page), then English confirms and tries the used link again. The email goes
  // out in the owner's own language: set for each run, put back after.
  const ownLanguage = sql(`SELECT language FROM users WHERE phone = '${SEED_OWNER_PHONE}'`);
  for (const lang of ["te", "en"] as const) {
    sql(`UPDATE users SET language = '${lang}' WHERE phone = '${SEED_OWNER_PHONE}'`);
    waitingChange();
    sql("DELETE FROM rate_limit_events");
    const c = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await useEnglish(c);
    const p = await c.newPage();
    try {
      await logIn(p, WEB_URL, SEED_OWNER_PHONE);
      await c.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
      await p.goto(`${WEB_URL}/owner/payments/settings`, { waitUntil: "networkidle" });
      const card = p.locator("#online-account");
      const ask = card.getByRole("button", { name: t(lang, "uo.ps.change.emailLink") });
      await ask.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await snap(p, payoutDir, `1-settings-email-me-a-link-390-${lang}`);
      const since = new Date();
      await ask.click();
      await expect(card).toContainText(t(lang, "uo.ps.change.linkSent"));
      await snap(p, payoutDir, `2-link-sent-390-${lang}`);

      const mail = await confirmEmail(since);
      const view = await c.newPage();
      await view.goto(`${MAILPIT_URL}/view/${mail.id}.html`);
      // The plain link under the button would show the token: masked before the screenshot.
      await view.evaluate(() => {
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode())
          n.textContent = (n.textContent ?? "").replace(/token=[A-Za-z0-9_-]*/g, "token=•••");
        // A long link breaks inside the token: drop what is left of it on later lines.
        for (const a of Array.from(document.querySelectorAll("a")))
          if (a.href.includes("token="))
            a.textContent = (a.textContent ?? "").replace(/token=.*$/s, "token=•••");
      });
      await snap(view, payoutDir, `3-email-390-${lang}`, true);
      await view.close();

      await p.goto(mail.link, { waitUntil: "networkidle" });
      await expect(p.getByRole("button", { name: t(lang, "uo.ps.cc.confirm") })).toBeVisible();
      await snap(p, payoutDir, `4-confirm-page-390-${lang}`);
      if (lang === "en") {
        await p.getByRole("button", { name: t(lang, "uo.ps.cc.confirm") }).click();
        await expect(p.getByText(t(lang, "uo.ps.change.done"))).toBeVisible();
        await snap(p, payoutDir, `5-confirmed-390-${lang}`);
        await p.goto(mail.link, { waitUntil: "networkidle" });
        await p.getByRole("button", { name: t(lang, "uo.ps.cc.confirm") }).click();
        await expect(p.getByRole("alert")).toBeVisible();
        await snap(p, payoutDir, `6-used-link-refused-390-${lang}`);
      }
    } finally {
      await c.close();
      sql(`UPDATE users SET language = '${ownLanguage}' WHERE phone = '${SEED_OWNER_PHONE}'`);
    }
  }
});

test("admin finds a person by exact email", async ({ browser }) => {
  for (const lang of ["en", "te"] as const) {
    sql("DELETE FROM rate_limit_events");
    const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await useEnglish(c);
    const p = await c.newPage();
    try {
      await logIn(p, ADMIN, SUPPORT_PHONE);
      await p.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 30_000 });
      await c.addCookies([{ name: "nivasgo-admin-locale", value: lang, url: ADMIN }]);
      await p.goto(`${ADMIN}/users`, { waitUntil: "networkidle" });
      const field = p.getByLabel(t(lang, "admin.usr.phone"));
      await field.fill(TENANT_EMAIL.toUpperCase());
      await p.getByRole("button", { name: t(lang, "admin.find"), exact: true }).click();
      await p.waitForURL(/person=/);
      await expect(p.getByText(TENANT_EMAIL).first()).toBeVisible();
      await snap(p, findDir, `1-found-by-email-390-${lang}`, true);
      await p.getByLabel(t(lang, "admin.usr.phone")).fill("demo9000019997@example");
      await p.getByRole("button", { name: t(lang, "admin.find"), exact: true }).click();
      await p.waitForURL(/person=/);
      await snap(p, findDir, `2-partial-email-refused-390-${lang}`);
    } finally {
      await c.close();
    }
  }
});
